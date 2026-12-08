// ClosurePlan tests — B9: conflict badge + version history; saving a new
// version names the current heads as parents (no accidental conflicts).

import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import '../testMockDexie.js';
import i18n from '../i18n.ts';
import { materializeOne, type Actor } from '@stabsstod/shared';
import { LocalStore } from '../localStore.js';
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
