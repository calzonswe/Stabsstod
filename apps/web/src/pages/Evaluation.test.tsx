// Evaluation tests — B9: conflict badge + version history; saving a new
// version names the current heads as parents (no accidental conflicts).

import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import '../testMockDexie.js';
import i18n from '../i18n.ts';
import { canPushRecord, materializeOne, type Actor } from '@stabsstod/shared';
import { LocalStore } from '../localStore.js';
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
