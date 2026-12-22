// SituationEditor tests — M18
//
// Versioning: each save creates a NEW VERSION of the same entity with the
// previous head as parent; the current picture shows the latest version.
// Diff: picking two versions renders +/- lines via renderSnapshotText/diffLines.
//
// This file enables RTL cleanup between tests (the global Vitest config has
// no auto-cleanup), so queries can use plain getBy* without stale DOM from
// earlier tests interfering.

import { describe, expect, it, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import '../testMockDexie.js';
import i18n from '../i18n.ts';
import SituationEditor from './SituationEditor.tsx';
import { LocalStore } from '../localStore.js';
import { canPushRecord, newRecord, renderSnapshotText, type Actor } from '@stabsstod/shared';
import { getDeviceId, loadHlcState, saveHlcState } from '../hlcStore.js';

const INCIDENT = 'incident-m18';
const CHIEF: Actor = { userId: 'user-1', incidentId: INCIDENT, role: 'chief_of_staff', functionIds: [] };

function makeStore(userId: string): LocalStore {
  return new LocalStore({ userId });
}

async function seedSnapshot(
  store: LocalStore,
  entityId: string,
  payload: Record<string, unknown>,
  authorId = 'user-2',
) {
  const state = loadHlcState();
  const { record, state: next } = newRecord({
    entityId,
    entityType: 'situation_snapshot',
    incidentId: INCIDENT,
    parentIds: [],
    functionId: null,
    authorId,
    deviceId: getDeviceId(),
    schemaVersion: 1,
    payload,
    createdAtClient: new Date().toISOString(),
    kind: 'put',
    state,
  });
  saveHlcState(next, getDeviceId());
  await store.ingestRemoteRecords([record]);
  return record;
}

describe('SituationEditor', () => {
  afterEach(() => {
    cleanup();
  });

  it('shows "no snapshot yet" when nothing is saved', async () => {
    const store = makeStore('user-m18-0');
    render(
      <I18nextProvider i18n={i18n}>
        <SituationEditor store={store} incidentId={INCIDENT} authorId="user-1" actor={CHIEF} />
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('Ingen lägesbild sparad än.')).toBeInTheDocument();
    });
  });

  it('unsaved typing survives store changes and incoming versions (D5)', async () => {
    const store = makeStore('user-m18-d5');
    await seedSnapshot(store, 'snap-d5', { whatHappened: 'Första' });
    render(
      <I18nextProvider i18n={i18n}>
        <SituationEditor store={store} incidentId={INCIDENT} authorId="user-1" actor={CHIEF} />
      </I18nextProvider>,
    );
    const box = await screen.findByRole('textbox', { name: 'Vad har hänt' });
    await waitFor(() => expect(box).toHaveValue('Första'));
    fireEvent.change(box, { target: { value: 'Osparad text' } });
    // Another user's unrelated write, then a new version of the picture.
    const state = loadHlcState();
    const { record, state: next } = newRecord({
      entityId: 'log-d5-other',
      entityType: 'log_entry',
      incidentId: INCIDENT,
      parentIds: [],
      functionId: null,
      authorId: 'user-2',
      deviceId: getDeviceId(),
      schemaVersion: 1,
      payload: { text: 'x', category: 'info', eventTime: new Date().toISOString(), visibility: 'incident' },
      createdAtClient: new Date().toISOString(),
      kind: 'put',
      state,
    });
    saveHlcState(next, getDeviceId());
    await store.ingestRemoteRecords([record]);
    await seedSnapshot(store, 'snap-d5', { whatHappened: 'Annans version' });
    await screen.findByText(/Annans version/);
    await new Promise((r) => setTimeout(r, 300));
    expect(screen.getByRole('textbox', { name: 'Vad har hänt' })).toHaveValue('Osparad text');
    // F1: the user is told, and saving makes a conflict instead of a silent overwrite.
    expect(screen.getByText(/En nyare version har kommit in medan du redigerade/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Spara som ny version' }));
    await waitFor(async () => {
      const recs = await store.getRecordsByEntity('snap-d5');
      expect(recs.some((r) => (r.payload as { whatHappened?: string }).whatHappened === 'Osparad text')).toBe(true);
    });
    expect((await store.getEntity('snap-d5'))?.conflict).toBe(true);
    expect(await screen.findByRole('button', { name: 'Konflikt' })).toBeInTheDocument();
  });

  it('saving creates a new version with the previous head as parent', async () => {
    const store = makeStore('user-m18-1');
    const first = await seedSnapshot(store, 'snapshot-m18-1', {
      whatHappened: 'Brand i lager 3',
      current: 'Släckningsarbete pågår',
      consequences: 'Rök i angränsande fastigheter',
      protectedValues: ['life', 'property'],
    });

    render(
      <I18nextProvider i18n={i18n}>
        <SituationEditor store={store} incidentId={INCIDENT} authorId="user-1" actor={CHIEF} />
      </I18nextProvider>,
    );

    // The current picture shows the latest version, and the editor is
    // pre-filled from the latest version (committed form state — waiting on
    // the value, not just the display, so the prefill effect has run).
    await waitFor(() => {
      const textareas = screen.getAllByRole('textbox') as HTMLTextAreaElement[];
      expect(textareas.length).toBe(6);
      expect(textareas[1].value).toBe('Släckningsarbete pågår');
    });

    // Change the "current" field (textarea order: whatHappened, current,
    // consequences, FIS ×3).
    const textareas = screen.getAllByRole('textbox') as HTMLTextAreaElement[];
    fireEvent.change(textareas[1], {
      target: { value: 'Brand under kontroll, varma fläcker bevakas' },
    });

    // Save as new version.
    fireEvent.click(screen.getByRole('button', { name: 'Spara som ny version' }));

    await waitFor(async () => {
      const records = await store.getRecordsByEntity('snapshot-m18-1');
      expect(records.length).toBe(2);
      const second = records.find((r) => r.id !== first.id)!;
      expect(second.kind).toBe('put');
      expect(second.parentIds).toContain(first.id);
      expect((second.payload as { current: string }).current).toBe(
        'Brand under kontroll, varma fläcker bevakas',
      );
    });

    // The current picture now shows the newest version's text.
    await waitFor(() => {
      expect(
        screen.getAllByText('Brand under kontroll, varma fläcker bevakas').length,
      ).toBeGreaterThan(0);
    });
  });

  it('offers exactly the five MSB protected values', async () => {
    const store = makeStore('user-d3-1');
    render(
      <I18nextProvider i18n={i18n}>
        <SituationEditor store={store} incidentId={INCIDENT} authorId="user-1" actor={CHIEF} />
      </I18nextProvider>,
    );
    await waitFor(() => {
      expect(screen.getByText('Ingen lägesbild sparad än.')).toBeInTheDocument();
    });
    for (const name of [
      'Människors liv och hälsa',
      'Samhällets funktionalitet',
      'Demokrati, rättssäkerhet och mänskliga fri- och rättigheter',
      'Miljö och ekonomiska värden',
      'Nationell suveränitet',
    ]) {
      expect(screen.getByRole('checkbox', { name })).toBeInTheDocument();
    }
    expect(screen.getAllByRole('checkbox')).toHaveLength(5);
  });

  it('opens a legacy snapshot with the matching new checkboxes checked', async () => {
    const store = makeStore('user-d3-2');
    await seedSnapshot(store, 'snapshot-d3-legacy', {
      current: 'Gammal lägesbild',
      protectedValues: ['life', 'property'],
    });
    render(
      <I18nextProvider i18n={i18n}>
        <SituationEditor store={store} incidentId={INCIDENT} authorId="user-1" actor={CHIEF} />
      </I18nextProvider>,
    );
    await waitFor(() => {
      expect(screen.getByRole('checkbox', { name: 'Människors liv och hälsa' })).toBeChecked();
    });
    expect(screen.getByRole('checkbox', { name: 'Miljö och ekonomiska värden' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Samhällets funktionalitet' })).not.toBeChecked();
  });

  it('protected values round-trip through a save', async () => {
    const store = makeStore('user-m18-2');
    render(
      <I18nextProvider i18n={i18n}>
        <SituationEditor store={store} incidentId={INCIDENT} authorId="user-1" actor={CHIEF} />
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('Ingen lägesbild sparad än.')).toBeInTheDocument();
    });

    // Check "Miljö" and "Liv" checkboxes, fill a field, save.
    fireEvent.click(screen.getByRole('checkbox', { name: 'Miljö och ekonomiska värden' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Människors liv och hälsa' }));
    const textareas = screen.getAllByRole('textbox') as HTMLTextAreaElement[];
    fireEvent.change(textareas[0], { target: { value: 'Kemutsläpp' } });
    fireEvent.click(screen.getByRole('button', { name: 'Spara som ny version' }));

    await waitFor(async () => {
      const records = await store.getRecordsByEntity('snapshot-incident-m18');
      expect(records.length).toBe(1);
      const payload = records[0].payload as { protectedValues: string[] };
      expect(payload.protectedValues).toContain('environment_economy');
      expect(payload.protectedValues).toContain('life_health');
    });
  });

  it('picking two versions shows a +/- diff', async () => {
    const store = makeStore('user-m18-3');
    const first = await seedSnapshot(store, 'snapshot-m18-3', {
      current: 'Brand släckt',
      protectedValues: [],
    });

    // Seed a second version directly (different payload).
    const state = loadHlcState();
    const secondPayload = {
      current: 'Brand släckt, 2 skadade transporteras',
      consequences: 'Kvarvarande varma fläcker',
      protectedValues: ['health'],
    };
    const { record: second, state: next2 } = newRecord({
      entityId: 'snapshot-m18-3',
      entityType: 'situation_snapshot',
      incidentId: INCIDENT,
      parentIds: [first.id],
      functionId: null,
      authorId: 'user-2',
      deviceId: getDeviceId(),
      schemaVersion: 1,
      payload: secondPayload,
      createdAtClient: new Date().toISOString(),
      kind: 'put',
      state,
    });
    saveHlcState(next2, getDeviceId());
    await store.ingestRemoteRecords([second]);

    render(
      <I18nextProvider i18n={i18n}>
        <SituationEditor store={store} incidentId={INCIDENT} authorId="user-1" actor={CHIEF} />
      </I18nextProvider>,
    );

    // Open version history.
    await waitFor(() => {
      expect(screen.getByText('Nuvarande lägesbild (senaste versionen)')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Versioner' }));
    expect(screen.getByRole('heading', { name: 'Jämför versioner' })).toBeInTheDocument();

    // Two versions listed as radio pairs (from/to).
    await waitFor(() => {
      expect(document.querySelectorAll('input[type="radio"]').length).toBe(4);
    });
    const radios = document.querySelectorAll('input[type="radio"]');
    fireEvent.click(radios[0]); // v1 "from"
    fireEvent.click(radios[3]); // v2 "to"

    // Diff shows added lines from renderSnapshotText of the new version.
    await waitFor(() => {
      expect(screen.getByText('Ändringar mellan versioner')).toBeInTheDocument();
    });
    const expectedAdded = renderSnapshotText(
      secondPayload,
      undefined,
      (v) => i18n.t(`situation.protected.${v}`),
    ).split('\n');
    const addedLines = Array.from(document.querySelectorAll('.bg-green-50'));
    const addedText = addedLines.map((el) => el.textContent);
    expect(addedText.length).toBe(expectedAdded.length);
    expect(addedText[0]).toContain(expectedAdded[0]);
    // And the removed line for the changed "current" field.
    const removedLines = Array.from(document.querySelectorAll('.bg-red-50'));
    expect(removedLines.length).toBeGreaterThan(0);
    expect(removedLines.some((el) => el.textContent?.includes('Brand släckt'))).toBe(true);
  });

  it('shows the conflict badge and version history for concurrent versions (B9)', async () => {
    const store = makeStore('user-m18-b9');
    const entityId = 'snap-b9-conflict';
    await seedSnapshot(store, entityId, { current: 'Version A', protectedValues: [] }, 'author-a');
    await seedSnapshot(store, entityId, { current: 'Version B', protectedValues: [] }, 'author-b');

    render(
      <I18nextProvider i18n={i18n}>
        <SituationEditor
          store={store}
          incidentId={INCIDENT}
          authorId="user-1"
          actor={{ userId: 'user-1', incidentId: INCIDENT, role: 'chief_of_staff', functionIds: [] }}
        />
      </I18nextProvider>,
    );

    const badge = await screen.findByRole('button', { name: 'Konflikt' });
    expect(screen.getByRole('button', { name: 'Versioner' })).toBeInTheDocument();
    fireEvent.click(badge);
    expect(screen.getByTestId('entity-history')).toBeInTheDocument();
    // Per-field difference labelled with the translated section name.
    expect(screen.getAllByText('Nuvarande läge').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Använd denna version').length).toBe(1);
  });
});

describe('SituationEditor write path (B11)', () => {
  afterEach(cleanup);

  it("a function lead's version carries their function — a record the server accepts", async () => {
    const store = makeStore('user-b11-s1');
    const lead: Actor = { userId: 'user-2', incidentId: INCIDENT, role: 'function_lead', functionIds: ['fn-1'] };
    render(
      <I18nextProvider i18n={i18n}>
        <SituationEditor store={store} incidentId={INCIDENT} authorId="user-2" actor={lead} />
      </I18nextProvider>,
    );
    await screen.findByText('Ingen lägesbild sparad än.');
    fireEvent.click(screen.getByRole('button', { name: 'Spara som ny version' }));
    await waitFor(async () => expect((await store.getPendingOutbox()).length).toBe(1));
    const [entry] = await store.getPendingOutbox();
    expect(entry.record.functionId).toBe('fn-1');
    expect(canPushRecord(lead, entry.record, null, {})).toBe(true);
  });

  it('staff without a function see no editor, only the hint', async () => {
    const store = makeStore('user-b11-s2');
    render(
      <I18nextProvider i18n={i18n}>
        <SituationEditor
          store={store}
          incidentId={INCIDENT}
          authorId="user-3"
          actor={{ userId: 'user-3', incidentId: INCIDENT, role: 'staff_member', functionIds: [] }}
        />
      </I18nextProvider>,
    );
    await screen.findByText('Ingen lägesbild sparad än.');
    expect(screen.queryByRole('button', { name: 'Spara som ny version' })).not.toBeInTheDocument();
    expect(screen.getByTestId('write-hint')).toHaveTextContent('inte placerad i någon funktion');
  });
});
