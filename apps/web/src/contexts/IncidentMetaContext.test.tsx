// IncidentMetaProvider tests — D2: names survive going offline.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import '../i18n.ts';
import { useMemberNames } from '../hooks/useMemberNames.js';
import { IncidentMetaProvider, useIncidentMeta } from './IncidentMetaContext.js';

function Names() {
  const meta = useIncidentMeta();
  return <div data-testid="names">{meta?.members.map((m) => m.displayName).join(',')}</div>;
}

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('IncidentMetaProvider', () => {
  it('fetches once, caches, and falls back to the cache when offline', async () => {
    const body = {
      incident: { id: 'i1', name: 'X', role: 'observer' },
      members: [{ id: 'u1', username: 'a', displayName: 'Anna', role: 'observer', functionIds: [] }],
      functions: [],
    };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => body }));
    const first = render(
      <IncidentMetaProvider incidentId="i1" userId="me">
        <Names />
      </IncidentMetaProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('names')).toHaveTextContent('Anna'));
    first.unmount();

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
    render(
      <IncidentMetaProvider incidentId="i1" userId="me">
        <Names />
      </IncidentMetaProvider>,
    );
    expect(screen.getByTestId('names')).toHaveTextContent('Anna');
  });

  it('with no cache: placeholder while loading, short id when offline', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
    function Who() {
      const { userName } = useMemberNames();
      return <div data-testid="who">{userName('abcd-1a2b')}</div>;
    }
    render(
      <IncidentMetaProvider incidentId="i2" userId="me">
        <Who />
      </IncidentMetaProvider>,
    );
    expect(screen.getByTestId('who')).toHaveTextContent('…');
    await waitFor(() => expect(screen.getByTestId('who')).toHaveTextContent('användare 1a2b'));
  });

  it('drops the cache on 403', async () => {
    localStorage.setItem(
      'stabsstod:incidentMeta:me:i3',
      JSON.stringify({ incident: null, members: [], functions: [] }),
    );
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 403 }));
    render(
      <IncidentMetaProvider incidentId="i3" userId="me">
        <Names />
      </IncidentMetaProvider>,
    );
    await waitFor(() => expect(localStorage.getItem('stabsstod:incidentMeta:me:i3')).toBeNull());
  });
});
