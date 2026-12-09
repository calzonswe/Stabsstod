// D2 fix round 2: a wipe announced by another tab clears the member-name
// cache here and blocks later cache writes.
import { render, screen, waitFor } from '@testing-library/react';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AuthBroadcastEvent } from '../sync/authBroadcast.js';

let handler: ((e: AuthBroadcastEvent) => void) | null = null;
vi.mock('../sync/authBroadcast.js', () => ({
  announceWipe: vi.fn(),
  onAuthBroadcast: (h: (e: AuthBroadcastEvent) => void) => {
    handler = h;
    return () => {};
  },
}));
vi.mock('../sync/activeSync.js', () => ({ shutdownAllSync: async () => {} }));

import { AuthProvider, useAuth } from './AuthContext.js';
import { IncidentMetaProvider } from './IncidentMetaContext.js';

function Who() {
  const { user } = useAuth();
  return <div data-testid="who">{user?.id ?? 'none'}</div>;
}

// waitFor's default 1 s limit is too tight when the whole suite runs in
// parallel and the machine is busy; wait for the effect, but allow it time.
const WAIT = { timeout: 10_000 };

afterEach(() => {
  handler = null;
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('wipe announced by another tab', () => {
  it('clears the names cache and suppresses later writes', async () => {
    handler = null;
    localStorage.setItem('stabsstod:incidentMeta:u1:i1', '{"incident":null,"members":[],"functions":[]}');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        String(url).includes('/api/auth/me')
          ? { ok: true, json: async () => ({ user: { id: 'u1', username: 'a', role: 'user', mustChangePassword: false } }) }
          : { ok: true, status: 200, json: async () => ({ incident: null, members: [], functions: [] }) },
      ),
    );
    render(
      <AuthProvider>
        <Who />
      </AuthProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('who')).toHaveTextContent('u1'), WAIT);
    expect(handler).not.toBeNull();
    await act(async () => handler?.({ type: 'wipe', userId: 'u1' }));
    expect(localStorage.getItem('stabsstod:incidentMeta:u1:i1')).toBeNull();
    // The sign-out is asynchronous (sync shutdown first): wait until it is done
    // so it cannot land in the middle of the next steps.
    await waitFor(() => expect(screen.getByTestId('who')).toHaveTextContent('none'), WAIT);

    // A provider that mounts later resets the flag, so test the flag through
    // an already-mounted provider: reload() after the wipe must not write.
    let reload: () => Promise<void> = async () => {};
    const { useIncidentMeta } = await import('./IncidentMetaContext.js');
    function Grab() {
      reload = useIncidentMeta()!.reload;
      return null;
    }
    render(
      <IncidentMetaProvider incidentId="i2" userId="u1">
        <Grab />
      </IncidentMetaProvider>,
    );
    await waitFor(() => expect(localStorage.getItem('stabsstod:incidentMeta:u1:i2')).not.toBeNull(), WAIT);
    localStorage.clear();
    await act(async () => handler?.({ type: 'wipe', userId: 'u1' }));
    await act(async () => reload());
    expect(localStorage.getItem('stabsstod:incidentMeta:u1:i2')).toBeNull();
  });
});
