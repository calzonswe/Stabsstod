// ClosurePlan tests — B9: conflict badge + version history; saving a new
// version names the current heads as parents (no accidental conflicts).

import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import '../testMockDexie.js';
import i18n from '../i18n.ts';
import { materializeOne, newRecord, type Actor } from '@stabsstod/shared';
import { LocalStore } from '../localStore.js';
import { getDeviceId, loadHlcState, saveHlcState } from '../hlcStore.js';
import { seedConcurrentVersions } from '../testConflict.js';
import { ClosurePlan } from './ClosurePlan.tsx';

const INCIDENT = 'incident-closure-b9';
const CHIEF: Actor = { userId: 'user-1', incidentId: INCIDENT, role: 'chief_of_staff', functionIds: [] };

function component(store: LocalStore, actor: Actor | null = CHIEF) {
  return render(
    <I18nextProvider i18n={i18n}>
      <ClosurePlan store={store} incidentId={INCIDENT} authorId="user-1" actor={actor} />
    </I18nextProvider>,
  );
}

afterEach(cleanup);

describe('ClosurePlan (B9)', () => {
  it('shows the conflict badge and version history for concurrent versions', async () => {
    const store = new LocalStore({ userId: 'user-closure-b9-1' });
    await seedConcurrentVersions(store, {
      entityId: `closure-plan-${INCIDENT}`,
      entityType: 'closure_plan',
      incidentId: INCIDENT,
      payloads: [
        { items: [], status: 'draft' },
        { items: [], status: 'active' },
      ],
    });
    component(store);
    const badge = await screen.findByRole('button', { name: 'Konflikt' });
    expect(screen.getByRole('button', { name: 'Versioner' })).toBeInTheDocument();
    fireEvent.click(badge);
    expect(screen.getByTestId('entity-history')).toBeInTheDocument();
    expect(screen.getAllByText('Använd denna version').length).toBe(1);
  });

  it('shows translated status and actions, and no unfilled placeholder in the form', async () => {
    const store = new LocalStore({ userId: 'user-closure-labels' });
    await seedConcurrentVersions(store, {
      entityId: `closure-plan-${INCIDENT}`,
      entityType: 'closure_plan',
      incidentId: INCIDENT,
      payloads: [{ items: [{ what: 'Loggbok', action: 'archive', owner: 'Karin' }], status: 'draft' }],
    });
    component(store);
    expect(await screen.findByText('Arkivera')).toBeInTheDocument();
    expect(screen.getByText('Utkast')).toBeInTheDocument();
    expect(screen.queryByText('draft')).toBeNull();
    expect(screen.queryByText('archive')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Redigera' }));
    expect(screen.getByText('Kungjord')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('{{');
  });

  it('a save after an existing version is a child of it, not a new head', async () => {
    const store = new LocalStore({ userId: 'user-closure-b9-2' });
    const entityId = `closure-plan-${INCIDENT}`;
    await seedConcurrentVersions(store, {
      entityId,
      entityType: 'closure_plan',
      incidentId: INCIDENT,
      payloads: [{ items: [{ what: 'Loggbok', action: 'archive', owner: 'Stabschef' }], status: 'draft' }],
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
    const store = new LocalStore({ userId: 'user-closure-d7' });
    const entityId = `closure-plan-${INCIDENT}`;
    const [v1] = await seedConcurrentVersions(store, {
      entityId,
      entityType: 'closure_plan',
      incidentId: INCIDENT,
      payloads: [{ items: [{ what: 'Loggbok', action: 'archive', owner: 'Stabschef' }], status: 'draft' }],
    });
    component(store);
    fireEvent.click(await screen.findByRole('button', { name: 'Redigera' }));
    // The base is read from the store; wait for that read (store ops are FIFO).
    await act(async () => { await store.getRecordsByIncident(INCIDENT); });
    expect(screen.queryByText(/En nyare version har kommit in medan du redigerade/)).toBeNull();
    // A colleague's newer version (child of v1) arrives while editing.
    const { record, state } = newRecord({
      entityId,
      entityType: 'closure_plan',
      incidentId: INCIDENT,
      parentIds: [v1!.id],
      functionId: null,
      authorId: 'user-2',
      deviceId: 'device-other',
      schemaVersion: 1,
      payload: { items: [{ what: 'Loggbok', action: 'archive', owner: 'Stabschef' }], status: 'active' },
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
    const store = new LocalStore({ userId: 'user-closure_plan-d7-first' });
    const entityId = `closure-plan-${INCIDENT}`;
    component(store);
    fireEvent.click(await screen.findByRole('button', { name: 'Redigera' }));
    await act(async () => { await store.getRecordsByIncident(INCIDENT); });
    fireEvent.change(screen.getByPlaceholderText('Vad ska göras'), { target: { value: 'Loggbok' } });
    fireEvent.change(screen.getByPlaceholderText('Ägare'), { target: { value: 'Stabschef' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lägg till' }));
    fireEvent.click(screen.getByRole('button', { name: 'Spara' }));
    await waitFor(async () => {
      const recs = await store.getRecordsByEntity(entityId);
      expect(recs).toHaveLength(1);
      expect(recs[0]!.parentIds).toEqual([]);
      expect(materializeOne(recs, entityId)?.conflict).toBe(false);
    });
  });
});

describe('ClosurePlan on a closed incident (B11)', () => {
  it('chief gets no edit button (the server rejects writes on a closed incident)', async () => {
    const store = new LocalStore({ userId: 'user-closure-b11' });
    const entityId = `closure-plan-${INCIDENT}`;
    await seedConcurrentVersions(store, {
      entityId,
      entityType: 'closure_plan',
      incidentId: INCIDENT,
      payloads: [{ items: [{ what: 'Loggbok', action: 'archive', owner: 'Stabschef' }], status: 'draft' }],
    });
    render(
      <I18nextProvider i18n={i18n}>
        <ClosurePlan store={store} incidentId={INCIDENT} authorId="user-1" actor={CHIEF} incidentStatus="closed" />
      </I18nextProvider>,
    );
    await screen.findByText('Loggbok');
    expect(screen.queryByRole('button', { name: 'Redigera' })).toBeNull();
  });
});
