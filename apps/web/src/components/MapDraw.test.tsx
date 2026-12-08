// MapDraw tests — B9: conflict marker in the feature list; the feature's
// edit panel carries the conflict badge, versions and resolve.
//
// terra-draw and the MapLibre adapter are stubbed: this test is about the
// panel, not drawing.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import '../testMockDexie.js';
import i18n from '../i18n.ts';
import { LocalStore } from '../localStore.js';
import { seedConcurrentVersions } from '../testConflict.js';
import { materializeOne, newRecord, type RecordEnvelope } from '@stabsstod/shared';
import { getDeviceId, loadHlcState, saveHlcState } from '../hlcStore.js';

// A controllable terra-draw stand-in: tests fire 'finish' themselves and
// decide what getSnapshotFeature returns (real drawing is covered by the
// adapter tests and the e2e suite).
const td = vi.hoisted(() => ({
  finish: null as null | ((id: string, ctx: { mode: string; action: string }) => void),
  features: new Map<string, unknown>(),
  modes: [] as string[],
  selected: [] as string[],
}));

vi.mock('terra-draw', () => {
  class Mode {}
  class Draw {
    start() {}
    stop() {}
    setMode(m: string) {
      td.modes.push(m);
    }
    on(ev: string, cb: never) {
      if (ev === 'finish') td.finish = cb;
    }
    off() {}
    hasFeature(id: string) {
      return td.features.has(id);
    }
    removeFeatures(ids: string[]) {
      for (const id of ids) td.features.delete(id);
    }
    addFeatures(fs: { id: string }[]) {
      for (const f of fs) td.features.set(f.id, f);
      return fs.map((f) => ({ id: f.id, valid: true }));
    }
    selectFeature(id: string) {
      td.selected.push(id);
    }
    getSnapshotFeature(id: string) {
      return td.features.get(id);
    }
    getFeaturesAtLngLat() {
      return [];
    }
  }
  return {
    TerraDraw: Draw,
    TerraDrawCircleMode: Mode,
    TerraDrawLineStringMode: Mode,
    TerraDrawPointMode: Mode,
    TerraDrawPolygonMode: Mode,
    TerraDrawSelectMode: Mode,
  };
});
vi.mock('../map/MapLibreAdapter.js', () => ({
  MapLibreTerraDrawAdapter: class {
    setSavedFeatures() {}
  },
  SAVED_LAYER_IDS: [],
  SEVERITY_PAINT: { info: '#000', warning: '#000', severe: '#000' },
}));

import MapDraw from './MapDraw.tsx';

const INCIDENT = 'incident-mapdraw-b9';

afterEach(() => {
  cleanup();
  td.finish = null;
  td.features.clear();
  td.modes.length = 0;
  td.selected.length = 0;
});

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

// ---------------------------------------------------------------------------
// D6: a terra-draw 'finish' becomes a map_feature record.
// ---------------------------------------------------------------------------

const CHIEF = { userId: 'user-1', incidentId: INCIDENT, role: 'chief_of_staff' as const, functionIds: [] };

function renderDraw(store: LocalStore, actor: Record<string, unknown> = CHIEF) {
  render(
    <I18nextProvider i18n={i18n}>
      <MapDraw
        map={{ on: () => {}, off: () => {} } as never}
        store={store}
        incidentId={INCIDENT}
        authorId="user-1"
        actor={actor as never}
      />
    </I18nextProvider>,
  );
}

async function mapFeatureRecords(store: LocalStore): Promise<RecordEnvelope[]> {
  return (await store.getRecordsByIncident(INCIDENT)).filter((r) => r.entityType === 'map_feature');
}

/** Draw: terra-draw holds the feature and fires finish with action 'draw'. */
function finishDrawing(id: string, mode: string, geometry: unknown, properties: Record<string, unknown> = {}) {
  td.features.set(id, { type: 'Feature', id, geometry, properties: { mode, ...properties } });
  act(() => td.finish!(id, { mode, action: 'draw' }));
}

async function saveNew(label: string) {
  fireEvent.change(await screen.findByLabelText(i18n.t('map.label')), { target: { value: label } });
  fireEvent.click(screen.getByRole('button', { name: i18n.t('map.form.saveFeature') }));
}

const SQUARE = [[[18, 59], [18.01, 59], [18.01, 59.01], [18, 59.01], [18, 59]]];

/** A terra-draw circle ring around [18, 59] with ~200 m radius. */
function circleRing(): number[][][] {
  const ring: number[][] = [];
  const dLat = 200 / 111_195;
  const dLng = dLat / Math.cos((59 * Math.PI) / 180);
  for (let i = 0; i < 64; i++) {
    const a = (2 * Math.PI * i) / 64;
    ring.push([18 + dLng * Math.cos(a), 59 + dLat * Math.sin(a)]);
  }
  ring.push(ring[0]!);
  return [ring];
}

describe('MapDraw drawing writes map_feature records (D6)', () => {
  it('polygon: finish → name → save writes a Polygon record; the drawing leaves terra-draw', async () => {
    const store = new LocalStore({ userId: 'user-mapdraw-d6-poly' });
    renderDraw(store);
    fireEvent.click(screen.getByRole('button', { name: i18n.t('map.mode.polygon') }));
    expect(td.modes).toContain('polygon');
    finishDrawing('td-poly', 'polygon', { type: 'Polygon', coordinates: SQUARE });
    await saveNew('Avspärrat område');
    await waitFor(async () => expect(await mapFeatureRecords(store)).toHaveLength(1));
    const [rec] = await mapFeatureRecords(store);
    expect(rec!.kind).toBe('put');
    expect(rec!.parentIds).toEqual([]);
    expect(rec!.payload).toMatchObject({
      label: 'Avspärrat område',
      geometry: { type: 'Polygon', coordinates: SQUARE },
      layer: 'situation',
      severity: 'info',
      validity: 'now',
    });
    expect((rec!.payload as { circle?: unknown }).circle).toBeUndefined();
    expect(td.features.has('td-poly')).toBe(false);
  });

  it('line: finish writes a LineString record', async () => {
    const store = new LocalStore({ userId: 'user-mapdraw-d6-line' });
    renderDraw(store);
    fireEvent.click(screen.getByRole('button', { name: i18n.t('map.mode.line') }));
    expect(td.modes).toContain('linestring');
    const coords = [[18, 59], [18.02, 59.01], [18.03, 59.0]];
    finishDrawing('td-line', 'linestring', { type: 'LineString', coordinates: coords });
    await saveNew('Omledningsväg');
    await waitFor(async () => expect(await mapFeatureRecords(store)).toHaveLength(1));
    const [rec] = await mapFeatureRecords(store);
    expect(rec!.payload).toMatchObject({ label: 'Omledningsväg', geometry: { type: 'LineString', coordinates: coords } });
  });

  it('circle: stored as its polygon plus circle {center, radiusM}', async () => {
    const store = new LocalStore({ userId: 'user-mapdraw-d6-circle' });
    renderDraw(store);
    fireEvent.click(screen.getByRole('button', { name: i18n.t('map.mode.circle') }));
    const ring = circleRing();
    finishDrawing('td-circle', 'circle', { type: 'Polygon', coordinates: ring }, { radiusKilometers: 0.2 });
    await saveNew('Riskområde');
    await waitFor(async () => expect(await mapFeatureRecords(store)).toHaveLength(1));
    const [rec] = await mapFeatureRecords(store);
    const p = rec!.payload as { geometry: { type: string; coordinates: unknown }; circle: { center: number[]; radiusM: number } };
    expect(p.geometry).toEqual({ type: 'Polygon', coordinates: ring });
    expect(p.circle.center[0]).toBeCloseTo(18, 4);
    expect(p.circle.center[1]).toBeCloseTo(59, 4);
    expect(Math.abs(p.circle.radiusM - 200)).toBeLessThan(3);
  });

  it('cancel discards the drawing and writes nothing', async () => {
    const store = new LocalStore({ userId: 'user-mapdraw-d6-cancel' });
    renderDraw(store);
    fireEvent.click(screen.getByRole('button', { name: i18n.t('map.mode.polygon') }));
    finishDrawing('td-x', 'polygon', { type: 'Polygon', coordinates: SQUARE });
    fireEvent.click(await screen.findByRole('button', { name: i18n.t('map.form.cancel') }));
    expect(td.features.has('td-x')).toBe(false);
    expect(await mapFeatureRecords(store)).toHaveLength(0);
  });

  it('observers get no drawing panel even if terra-draw finishes', async () => {
    const store = new LocalStore({ userId: 'user-mapdraw-d6-obs' });
    renderDraw(store, { ...CHIEF, role: 'observer' });
    finishDrawing('td-o', 'polygon', { type: 'Polygon', coordinates: SQUARE });
    expect(screen.queryByRole('button', { name: i18n.t('map.form.saveFeature') })).toBeNull();
  });
});

describe('MapDraw editing a saved feature (D6)', () => {
  const base = {
    label: 'Brandområde',
    layer: 'situation',
    geometry: { type: 'Polygon', coordinates: SQUARE },
    severity: 'warning',
    validity: 'now',
  };

  async function remoteVersion(store: LocalStore, entityId: string, payload: unknown, parentIds: string[]) {
    const { record, state } = newRecord({
      entityId,
      entityType: 'map_feature',
      incidentId: INCIDENT,
      parentIds,
      functionId: null,
      authorId: 'other-user',
      deviceId: 'other-device',
      schemaVersion: 1,
      payload,
      createdAtClient: new Date().toISOString(),
      kind: 'put',
      state: loadHlcState(),
    });
    saveHlcState(state, getDeviceId());
    await store.ingestRemoteRecords([record]);
    return record;
  }

  it('✎ loads the shape into terra-draw; a drag + save writes a new version on the base', async () => {
    const store = new LocalStore({ userId: 'user-mapdraw-d6-edit' });
    const [v1] = await seedConcurrentVersions(store, {
      entityId: 'feat-edit',
      entityType: 'map_feature',
      incidentId: INCIDENT,
      payloads: [base],
    });
    renderDraw(store);
    await screen.findByText('Brandområde');
    fireEvent.click(screen.getByRole('button', { name: i18n.t('map.edit') }));
    expect(td.features.has('feat-edit')).toBe(true);
    expect(td.selected).toContain('feat-edit');

    const moved = [[[18.1, 59], [18.11, 59], [18.11, 59.01], [18.1, 59.01], [18.1, 59]]];
    td.features.set('feat-edit', {
      type: 'Feature',
      id: 'feat-edit',
      geometry: { type: 'Polygon', coordinates: moved },
      properties: { mode: 'polygon' },
    });
    act(() => td.finish!('feat-edit', { mode: 'select', action: 'dragFeature' }));
    expect(await screen.findByText(i18n.t('map.shapeChanged'))).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: i18n.t('map.form.save') }));

    await waitFor(async () => {
      const mat = materializeOne(await store.getRecordsByEntity('feat-edit'), 'feat-edit');
      expect(mat!.history).toHaveLength(2);
    });
    const mat = materializeOne(await store.getRecordsByEntity('feat-edit'), 'feat-edit')!;
    const mine = mat.history.find((r) => r.authorId === 'user-1')!;
    expect(mine.parentIds).toEqual([v1!.id]);
    expect((mine.payload as { geometry: unknown }).geometry).toEqual({ type: 'Polygon', coordinates: moved });
    expect(mat.conflict).toBe(false);
    // Panel closed, edit copy left terra-draw.
    await waitFor(() => expect(td.features.has('feat-edit')).toBe(false));
  });

  it('a version that arrived during editing: notice shown, save becomes a conflict', async () => {
    const store = new LocalStore({ userId: 'user-mapdraw-d6-base' });
    const [v1] = await seedConcurrentVersions(store, {
      entityId: 'feat-base',
      entityType: 'map_feature',
      incidentId: INCIDENT,
      payloads: [base],
    });
    renderDraw(store);
    await screen.findByText('Brandområde');
    fireEvent.click(screen.getByRole('button', { name: i18n.t('map.edit') }));
    const v2 = await remoteVersion(store, 'feat-base', { ...base, severity: 'severe' }, [v1!.id]);
    expect(await screen.findByText(i18n.t('editor.newerVersion'))).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(i18n.t('map.label')), { target: { value: 'Mitt namn' } });
    fireEvent.click(screen.getByRole('button', { name: i18n.t('map.form.save') }));
    await waitFor(async () => {
      const mat = materializeOne(await store.getRecordsByEntity('feat-base'), 'feat-base');
      expect(mat!.conflict).toBe(true);
      expect(mat!.heads.map((h) => h.id)).toContain(v2.id);
    });
  });

  it('a saved circle is loaded into terra-draw as a circle with its radius', async () => {
    const store = new LocalStore({ userId: 'user-mapdraw-d6-circle-edit' });
    await seedConcurrentVersions(store, {
      entityId: 'feat-circle',
      entityType: 'map_feature',
      incidentId: INCIDENT,
      payloads: [{ ...base, geometry: { type: 'Polygon', coordinates: circleRing() }, circle: { center: [18, 59], radiusM: 200 } }],
    });
    renderDraw(store);
    await screen.findByText('Brandområde');
    fireEvent.click(screen.getByRole('button', { name: i18n.t('map.edit') }));
    const f = td.features.get('feat-circle') as { properties: Record<string, unknown> };
    expect(f.properties.mode).toBe('circle');
    expect(f.properties.radiusKilometers).toBe(0.2);
  });

  it('observers open the panel read-only: nothing is loaded into terra-draw', async () => {
    const store = new LocalStore({ userId: 'user-mapdraw-d6-obs-edit' });
    await seedConcurrentVersions(store, {
      entityId: 'feat-ro',
      entityType: 'map_feature',
      incidentId: INCIDENT,
      functionId: 'fn-1',
      payloads: [base],
    });
    renderDraw(store, { ...CHIEF, role: 'observer' });
    await screen.findByText('Brandområde');
    fireEvent.click(screen.getByRole('button', { name: i18n.t('map.edit') }));
    expect(td.features.has('feat-ro')).toBe(false);
    expect(screen.queryByRole('button', { name: i18n.t('map.form.save') })).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// D6 fix round 1: unsaved shapes are never dropped without asking; retract
// uses the shared dialog and stays open on failure.
// ---------------------------------------------------------------------------

describe('MapDraw unsaved work (D6 fix round 1)', () => {
  const saved = {
    label: 'Sparad yta',
    layer: 'situation',
    geometry: { type: 'Polygon', coordinates: SQUARE },
    severity: 'info',
    validity: 'now',
  };

  it('a finished drawing switches to select and selects it (no second drawing by accident)', async () => {
    const store = new LocalStore({ userId: 'user-mapdraw-r1-select' });
    renderDraw(store);
    fireEvent.click(screen.getByRole('button', { name: i18n.t('map.mode.polygon') }));
    finishDrawing('td-a', 'polygon', { type: 'Polygon', coordinates: SQUARE });
    await waitFor(() => expect(td.modes.at(-1)).toBe('select'));
    expect(td.selected).toContain('td-a');
    expect(screen.getByRole('button', { name: i18n.t('map.mode.select') })).toHaveAttribute('aria-pressed', 'true');
  });

  it('picking a drawing tool with an unsaved drawing asks first; "keep" keeps it, "discard" removes it from terra-draw', async () => {
    const store = new LocalStore({ userId: 'user-mapdraw-r1-tool' });
    renderDraw(store);
    fireEvent.click(screen.getByRole('button', { name: i18n.t('map.mode.polygon') }));
    finishDrawing('td-b', 'polygon', { type: 'Polygon', coordinates: SQUARE });
    await screen.findByTestId('map-feature-panel');

    fireEvent.click(screen.getByRole('button', { name: i18n.t('map.mode.line') }));
    expect(await screen.findByText(i18n.t('map.discard.body'))).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: i18n.t('map.discard.keep') }));
    expect(td.features.has('td-b')).toBe(true);
    expect(screen.getByTestId('map-feature-panel')).toBeInTheDocument();
    expect(td.modes.at(-1)).not.toBe('linestring');

    fireEvent.click(screen.getByRole('button', { name: i18n.t('map.mode.line') }));
    fireEvent.click(await screen.findByRole('button', { name: i18n.t('map.discard.confirmNew') }));
    expect(td.features.has('td-b')).toBe(false);
    expect(screen.queryByTestId('map-feature-panel')).toBeNull();
    expect(td.modes.at(-1)).toBe('linestring');
  });

  it('opening another feature with an unsaved drawing asks first', async () => {
    const store = new LocalStore({ userId: 'user-mapdraw-r1-open' });
    await seedConcurrentVersions(store, { entityId: 'feat-s', entityType: 'map_feature', incidentId: INCIDENT, payloads: [saved] });
    renderDraw(store);
    await screen.findByText('Sparad yta');
    fireEvent.click(screen.getByRole('button', { name: i18n.t('map.mode.polygon') }));
    finishDrawing('td-c', 'polygon', { type: 'Polygon', coordinates: SQUARE });
    await screen.findByTestId('map-feature-panel');
    fireEvent.click(screen.getByRole('button', { name: i18n.t('map.edit') }));
    fireEvent.click(await screen.findByRole('button', { name: i18n.t('map.discard.confirmNew') }));
    expect(td.features.has('td-c')).toBe(false);
    expect(await screen.findByText(i18n.t('map.editFeature'))).toBeInTheDocument();
    expect(td.features.has('feat-s')).toBe(true);
  });

  it('a changed shape in the edit panel: a drawing tool asks first; unchanged → no question', async () => {
    const store = new LocalStore({ userId: 'user-mapdraw-r1-edit' });
    await seedConcurrentVersions(store, { entityId: 'feat-e', entityType: 'map_feature', incidentId: INCIDENT, payloads: [saved] });
    renderDraw(store);
    await screen.findByText('Sparad yta');
    // Unchanged: switching tool just closes the panel.
    fireEvent.click(screen.getByRole('button', { name: i18n.t('map.edit') }));
    fireEvent.click(screen.getByRole('button', { name: i18n.t('map.mode.point') }));
    expect(screen.queryByText(i18n.t('map.discard.body'))).toBeNull();
    expect(screen.queryByTestId('map-feature-panel')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: i18n.t('map.edit') }));
    act(() => td.finish!('feat-e', { mode: 'select', action: 'dragFeature' }));
    await screen.findByText(i18n.t('map.shapeChanged'));
    fireEvent.click(screen.getByRole('button', { name: i18n.t('map.mode.point') }));
    expect(await screen.findByText(i18n.t('map.discard.body'))).toBeInTheDocument();
    // An edit of a saved shape keeps the "change" wording (a new drawing says "drawing").
    expect(screen.getByRole('button', { name: i18n.t('map.discard.confirm') })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: i18n.t('map.discard.confirmNew') })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: i18n.t('map.discard.keep') }));
    expect(screen.getByText(i18n.t('map.shapeChanged'))).toBeInTheDocument();
  });
});

describe('MapDraw retract (D6 fix round 1)', () => {
  const saved = {
    label: 'Att återkalla',
    layer: 'situation',
    geometry: { type: 'Point', coordinates: [18, 59] },
    severity: 'info',
    validity: 'now',
  };

  it('uses the shared dialog; a failed write keeps it open with a translated error', async () => {
    const store = new LocalStore({ userId: 'user-mapdraw-r1-retract' });
    await seedConcurrentVersions(store, { entityId: 'feat-r', entityType: 'map_feature', incidentId: INCIDENT, payloads: [saved] });
    renderDraw(store);
    await screen.findByText('Att återkalla');
    const spy = vi.spyOn(store, 'addLocalRecord').mockRejectedValueOnce(new Error('disk full'));
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    fireEvent.click(screen.getByRole('button', { name: i18n.t('map.retract') }));
    fireEvent.change(await screen.findByLabelText(i18n.t('retract.reason')), { target: { value: 'Fel plats' } });
    const submit = () => {
      const form = screen.getByLabelText(i18n.t('retract.reason')).closest('form')!;
      fireEvent.submit(form);
    };
    submit();
    expect(await screen.findByText(i18n.t('retract.failed'))).toBeInTheDocument();
    expect(screen.getByLabelText(i18n.t('retract.reason'))).toHaveValue('Fel plats');

    // Second try succeeds: dialog closes, retract record written.
    submit();
    await waitFor(() => expect(screen.queryByLabelText(i18n.t('retract.reason'))).toBeNull());
    const mat = materializeOne(await store.getRecordsByEntity('feat-r'), 'feat-r');
    expect(mat!.retracted).toBe(true);
    spy.mockRestore();
    err.mockRestore();
  });
});
