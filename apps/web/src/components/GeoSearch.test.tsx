// GeoSearch "mark as affected area" — B11 fix round 1.
//
// The map_feature record goes through the normal offline-first write path
// (newRecord with the persisted HLC state → store.addLocalRecord → outbox),
// carries the function the caller passes, and is never POSTed directly to
// /api/sync/push. Without write permission the action is not offered.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import '../testMockDexie.js';
import i18n from '../i18n.ts';
import { LocalStore } from '../localStore.js';
import { loadHlcState } from '../hlcStore.js';
import { hlcParse } from '@stabsstod/shared';
import GeoSearch from './GeoSearch.tsx';

const INCIDENT = 'incident-geo-b11';
const AREA = {
  id: 'area-1',
  type: 'area',
  name: 'Uppsala kommun',
  kind: 'kommun',
  bbox: null,
  geojson: { type: 'Polygon', coordinates: [[[17, 59], [18, 59], [18, 60], [17, 59]]] },
};

function stubFetch() {
  const calls: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    calls.push(String(url));
    return { ok: true, json: async () => ({ results: [AREA] }) };
  });
  return calls;
}

const fakeMap = { fitBounds: () => {}, easeTo: () => {} };

async function openResult(canWrite: boolean, store: LocalStore) {
  render(
    <I18nextProvider i18n={i18n}>
      <GeoSearch
        map={fakeMap as never}
        store={store}
        incidentId={INCIDENT}
        authorId="user-1"
        functionId="fn-1"
        canWrite={canWrite}
      />
    </I18nextProvider>,
  );
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'Uppsala' } });
  fireEvent.click(await screen.findByRole('option', { name: /Uppsala kommun/ }));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GeoSearch mark as affected area (B11)', () => {
  it('writes the map feature through the local store with a real HLC and the given function', async () => {
    const calls = stubFetch();
    const store = new LocalStore({ userId: 'user-geo-b11-1' });
    await openResult(true, store);
    fireEvent.click(screen.getByRole('button', { name: i18n.t('geo.markAffected') }));

    await waitFor(async () => expect((await store.getPendingOutbox()).length).toBe(1), { timeout: 5000 });
    const [entry] = await store.getPendingOutbox();
    expect(entry.record.entityType).toBe('map_feature');
    expect(entry.record.functionId).toBe('fn-1');
    expect(entry.record.authorId).toBe('user-1');
    // HLC is the device clock: ticked from loadHlcState and saved back, not
    // the old hard-coded constant.
    expect(entry.record.hlc).not.toBe('000000000000001-00001-browser');
    const { wall, counter } = hlcParse(entry.record.hlc);
    expect(loadHlcState()).toEqual({ wall, counter });
    // Nothing was POSTed straight to the sync endpoint.
    expect(calls.some((u) => u.includes('/api/sync/push'))).toBe(false);
  });

  it('is not offered without write permission', async () => {
    stubFetch();
    const store = new LocalStore({ userId: 'user-geo-b11-2' });
    await openResult(false, store);
    expect(screen.queryByRole('button', { name: i18n.t('geo.markAffected') })).toBeNull();
    expect(await store.getPendingOutbox()).toHaveLength(0);
  });
});
