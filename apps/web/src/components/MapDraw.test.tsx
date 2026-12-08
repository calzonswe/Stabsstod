// MapDraw tests — B9: conflict marker in the feature list; the feature's
// edit panel carries the conflict badge, versions and resolve.
//
// terra-draw and the MapLibre adapter are stubbed: this test is about the
// panel, not drawing.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import '../testMockDexie.js';
import i18n from '../i18n.ts';
import { LocalStore } from '../localStore.js';
import { seedConcurrentVersions } from '../testConflict.js';

vi.mock('terra-draw', () => {
  class Stub {
    start() {}
    stop() {}
    setMode() {}
  }
  return {
    TerraDraw: Stub,
    TerraDrawCircleMode: Stub,
    TerraDrawLineStringMode: Stub,
    TerraDrawPointMode: Stub,
    TerraDrawPolygonMode: Stub,
    TerraDrawSelectMode: Stub,
  };
});
vi.mock('../map/MapLibreAdapter.js', () => ({
  MapLibreAdapter: class {
    setFeatures() {}
  },
  SEVERITY_PAINT: { info: '#000', warning: '#000', severe: '#000' },
}));

import MapDraw from './MapDraw.tsx';

const INCIDENT = 'incident-mapdraw-b9';

afterEach(cleanup);

describe('MapDraw conflict and history (B9)', () => {
  it('marks the conflicted feature and shows badge + versions in its edit panel', async () => {
    const store = new LocalStore({ userId: 'user-mapdraw-b9' });
    const f = {
      label: 'Avspärrning',
      layer: 'situation',
      geometry: { type: 'Point', coordinates: [18, 59] },
      severity: 'info',
      validity: 'now',
    };
    await seedConcurrentVersions(store, {
      entityId: 'feat-b9',
      entityType: 'map_feature',
      incidentId: INCIDENT,
      functionId: 'fn-1',
      payloads: [f, { ...f, severity: 'severe' }],
    });
    const fakeMap = { on: () => {}, off: () => {} };
    render(
      <I18nextProvider i18n={i18n}>
        <MapDraw
          map={fakeMap as never}
          store={store}
          incidentId={INCIDENT}
          authorId="user-1"
          actor={{ userId: 'user-1', incidentId: INCIDENT, role: 'staff_member', functionIds: ['fn-1'] }}
        />
      </I18nextProvider>,
    );
    expect(await screen.findByTestId('map-conflict-feat-b9')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: i18n.t('map.edit') }));
    const badge = await screen.findByRole('button', { name: 'Konflikt' });
    expect(screen.getByRole('button', { name: 'Versioner' })).toBeInTheDocument();
    fireEvent.click(badge);
    expect(screen.getByTestId('entity-history')).toBeInTheDocument();
    expect(screen.getAllByText('Allvarlighetsgrad').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Använd denna version').length).toBe(1);
  });
});

describe('MapDraw write gating (B11)', () => {
  const feature = {
    label: 'Brandplats',
    layer: 'situation',
    geometry: { type: 'Point', coordinates: [18, 59] },
    severity: 'info',
    validity: 'now',
  };
  async function renderAs(actor: { role: 'observer' | 'staff_member'; functionIds: string[] }) {
    const store = new LocalStore({ userId: `user-mapdraw-b11-${actor.role}` });
    await seedConcurrentVersions(store, {
      entityId: 'feat-b11',
      entityType: 'map_feature',
      incidentId: INCIDENT,
      functionId: 'fn-1',
      payloads: [feature],
    });
    render(
      <I18nextProvider i18n={i18n}>
        <MapDraw
          map={{ on: () => {}, off: () => {} } as never}
          store={store}
          incidentId={INCIDENT}
          authorId="user-1"
          actor={{ userId: 'user-1', incidentId: INCIDENT, ...actor }}
        />
      </I18nextProvider>,
    );
    await screen.findByText('Brandplats');
  }

  it('observers: only the select tool, a hint, no retract and no save', async () => {
    await renderAs({ role: 'observer', functionIds: [] });
    expect(screen.queryByRole('button', { name: i18n.t('map.mode.point') })).toBeNull();
    expect(screen.getByTestId('write-hint')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: i18n.t('map.retract') })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: i18n.t('map.edit') }));
    expect(screen.queryByRole('button', { name: i18n.t('map.form.save') })).toBeNull();
  });

  it('staff in the feature function: drawing tools and save on edit', async () => {
    await renderAs({ role: 'staff_member', functionIds: ['fn-1'] });
    expect(screen.getByRole('button', { name: i18n.t('map.mode.point') })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: i18n.t('map.edit') }));
    expect(screen.getByRole('button', { name: i18n.t('map.form.save') })).toBeInTheDocument();
  });
});
