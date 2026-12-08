// Evaluation tests — B9: conflict badge + version history; saving a new
// version names the current heads as parents (no accidental conflicts).

import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import '../testMockDexie.js';
import i18n from '../i18n.ts';
import { canPushRecord, materializeOne, newRecord, type Actor } from '@stabsstod/shared';
import { LocalStore } from '../localStore.js';
import { getDeviceId, loadHlcState, saveHlcState } from '../hlcStore.js';
import { seedConcurrentVersions } from '../testConflict.js';
import { Evaluation } from './Evaluation.tsx';

const INCIDENT = 'incident-eval-b9';
const CHIEF: Actor = { userId: 'user-1', incidentId: INCIDENT, role: 'chief_of_staff', functionIds: [] };
const AAR = { why: 'A', what: 'B', whoAffected: 'C', how: 'D', useOfResult: 'E', learnings: [] };

function component(store: LocalStore, actor: Actor | null = CHIEF) {
  return render(
    <I18nextProvider i18n={i18n}>
      <Evaluation store={store} incidentId={INCIDENT} authorId="user-1" actor={actor} />
    </I18nextProvider>,
  );
}

afterEach(cleanup);

describe('Evaluation (B9)', () => {
  it('shows the conflict badge and version history for concurrent versions', async () => {
    const store = new LocalStore({ userId: 'user-eval-b9-1' });
    await seedConcurrentVersions(store, {
      entityId: `evaluation-${INCIDENT}`,
      entityType: 'evaluation',
      incidentId: INCIDENT,
      payloads: [AAR, { ...AAR, how: 'Workshop' }],
    });
    component(store);
    const badge = await screen.findByRole('button', { name: 'Konflikt' });
    expect(screen.getByRole('button', { name: 'Versioner' })).toBeInTheDocument();
    fireEvent.click(badge);
    expect(screen.getByTestId('entity-history')).toBeInTheDocument();
    expect(screen.getAllByText('Hur ska utvärderingen gå till?').length).toBeGreaterThan(0);
  });

  it('a save after an existing version is a child of it, not a new head', async () => {
    const store = new LocalStore({ userId: 'user-eval-b9-2' });
    const entityId = `evaluation-${INCIDENT}`;
    await seedConcurrentVersions(store, {
      entityId,
      entityType: 'evaluation',
      incidentId: INCIDENT,
      payloads: [AAR],
    });
    component(store);
    fireEvent.click(await screen.findByRole('button', { name: 'Redigera' }));
    fireEvent.click(screen.getByRole('button', { name: 'Spara' }));
    await waitFor(async () => {
      const records = await store.getRecordsByEntity(entityId);
      expect(records).toHaveLength(2);
      expect(materializeOne(records, entityId)?.conflict).toBe(false);
    });
  });

  it('D7: saves against the version the editor was opened from; a newer incoming version becomes a conflict', async () => {
    const store = new LocalStore({ userId: 'user-eval-d7' });
    const entityId = `evaluation-${INCIDENT}`;
    const [v1] = await seedConcurrentVersions(store, {
      entityId,
      entityType: 'evaluation',
      incidentId: INCIDENT,
      payloads: [AAR],
    });
    component(store);
    fireEvent.click(await screen.findByRole('button', { name: 'Redigera' }));
    // The base is read from the store; wait for that read (store ops are FIFO).
    await act(async () => { await store.getRecordsByIncident(INCIDENT); });
    expect(screen.queryByText(/En nyare version har kommit in medan du redigerade/)).toBeNull();
    // A colleague's newer version (child of v1) arrives while editing.
    const { record, state } = newRecord({
      entityId,
      entityType: 'evaluation',
      incidentId: INCIDENT,
      parentIds: [v1!.id],
      functionId: null,
      authorId: 'user-2',
      deviceId: 'device-other',
      schemaVersion: 1,
      payload: { ...AAR, how: 'Workshop' },
      createdAtClient: new Date().toISOString(),
      kind: 'put',
      state: loadHlcState(),
    });
    saveHlcState(state, getDeviceId());
    await store.ingestRemoteRecords([record]);
    expect(await screen.findByText(/En nyare version har kommit in medan du redigerade/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Spara' }));
    await waitFor(async () => {
      const recs = await store.getRecordsByEntity(entityId);
      expect(recs).toHaveLength(3);
      const mine = recs.find((r) => r.authorId === 'user-1');
      expect(mine?.parentIds).toEqual([v1!.id]);
      expect(materializeOne(recs, entityId)?.conflict).toBe(true);
    });
  });

  it('D7: the first version (nothing saved yet) is one record without parents, no conflict', async () => {
    const store = new LocalStore({ userId: 'user-evaluation-d7-first' });
    const entityId = `evaluation-${INCIDENT}`;
    component(store);
    fireEvent.click(await screen.findByRole('button', { name: 'Redigera' }));
    await act(async () => { await store.getRecordsByIncident(INCIDENT); });
    screen.getAllByRole('textbox').slice(0, 5).forEach((box, i) => fireEvent.change(box, { target: { value: `Svar ${i}` } }));
    fireEvent.click(screen.getByRole('button', { name: 'Spara' }));
    await waitFor(async () => {
      const recs = await store.getRecordsByEntity(entityId);
      expect(recs).toHaveLength(1);
      expect(recs[0]!.parentIds).toEqual([]);
      expect(materializeOne(recs, entityId)?.conflict).toBe(false);
    });
  });
});

describe('Evaluation write path (B11)', () => {
  it("a staff member's version carries their function and is accepted, also on a closed incident", async () => {
    const store = new LocalStore({ userId: 'user-eval-b11' });
    const entityId = `evaluation-${INCIDENT}`;
    await seedConcurrentVersions(store, { entityId, entityType: 'evaluation', incidentId: INCIDENT, payloads: [AAR] });
    const staff: Actor = { userId: 'user-2', incidentId: INCIDENT, role: 'staff_member', functionIds: ['fn-1'] };
    render(
      <I18nextProvider i18n={i18n}>
        <Evaluation store={store} incidentId={INCIDENT} authorId="user-2" actor={staff} incidentStatus="closed" />
      </I18nextProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Redigera' }));
    fireEvent.click(screen.getByRole('button', { name: 'Spara' }));
    await waitFor(async () => expect((await store.getPendingOutbox()).length).toBe(1));
    const [entry] = await store.getPendingOutbox();
    expect(entry.record.functionId).toBe('fn-1');
    expect(canPushRecord(staff, entry.record, null, { incidentStatus: 'closed' })).toBe(true);
  });

  it('staff without a function: no edit button, a hint', async () => {
    const store = new LocalStore({ userId: 'user-eval-b11-2' });
    component(store, { userId: 'user-3', incidentId: INCIDENT, role: 'staff_member', functionIds: [] });
    expect(await screen.findByTestId('write-hint')).toHaveTextContent('inte placerad i någon funktion');
    expect(screen.queryByRole('button', { name: 'Redigera' })).toBeNull();
  });
});
