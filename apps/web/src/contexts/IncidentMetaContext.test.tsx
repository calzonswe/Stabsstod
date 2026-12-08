// IncidentMetaProvider tests — D2: names survive going offline.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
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
});
