// Logbook tests — M16
//
// Uses the real LocalStore over fake-indexeddb (wired in testSetup.ts):
//   create offline → entry appears immediately in the list
//   retract with reason → entry shown struck through
//   conflict banner + merge record parents

import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import '../testMockDexie.js';
import i18n from '../i18n.ts';
import Logbook from './Logbook.tsx';
import { LocalStore } from '../localStore.js';
import { canPushRecord, materializeOne, newRecord, type Actor, type RecordEnvelope } from '@stabsstod/shared';
import { getDeviceId, loadHlcState, saveHlcState } from '../hlcStore.js';
import { member, metaWrapper } from '../testMeta.js';
import { seedConcurrentVersions, seedRetracted } from '../testConflict.js';
import { expectRetractedShownThenHidden } from '../testRetracted.js';

const INCIDENT = 'incident-m16';
const CHIEF: Actor = {
  userId: 'user-1',
  incidentId: INCIDENT,
  role: 'chief_of_staff',
  functionIds: [],
};

function makeLocalStore(userId: string): LocalStore {
  return new LocalStore({ userId });
}

async function seedConflictingHeads(
  store: LocalStore,
): Promise<{ heads: RecordEnvelope[]; entityId: string }> {
  const entityId = 'entity-conflict-1';
  const heads: RecordEnvelope[] = [];
  for (const [i, text] of ['Version A', 'Version B'].entries()) {
    const state = loadHlcState();
    const { record, state: next } = newRecord({
      entityId,
      entityType: 'log_entry',
      incidentId: INCIDENT,
      parentIds: [],
      functionId: null,
      authorId: `author-${i}`,
      deviceId: `device-${i}`,
      schemaVersion: 1,
      payload: {
        text,
        category: 'info',
        eventTime: new Date().toISOString(),
        visibility: 'incident',
      },
      createdAtClient: new Date().toISOString(),
      kind: 'put',
      state,
    });
    saveHlcState(next, getDeviceId());
    // Ingest as if pulled from the server (bypasses outbox).
    await store.ingestRemoteRecords([record]);
    heads.push(record);
  }
  return { heads, entityId };
}

afterEach(cleanup);

describe('Logbook (offline-first write path)', () => {
  it('created entry appears immediately in the list, before any sync', async () => {
    const store = makeLocalStore('user-m16-1');
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <Logbook store={store} incidentId={INCIDENT} authorId="user-1" actor={CHIEF} />
      </I18nextProvider>,
    );

    // Open the form and fill it in.
    await waitFor(() => {
      expect(screen.getAllByText('Ny loggpost').length).toBeGreaterThan(0);
    });
    fireEvent.click(screen.getAllByText('Ny loggpost')[0]);

    const textarea = container.querySelector('textarea')!;
    fireEvent.change(textarea, { target: { value: 'Brand i lager 3' } });

    // Submit — writes to local Dexie + outbox; no server involved.
    const saveButtons = screen.getAllByText('Spara');
    fireEvent.click(saveButtons[0]);

    // The entry is visible immediately from local data.
    await waitFor(() => {
      expect(screen.getAllByText('Brand i lager 3').length).toBeGreaterThan(0);
    });

    // It is in the outbox, waiting to sync.
    const pending = await store.getPendingOutbox();
    expect(pending.length).toBe(1);
    expect(pending[0].record.entityType).toBe('log_entry');
    expect(
      (pending[0].record.payload as { text: string }).text,
    ).toBe('Brand i lager 3');
  });

  it("tags a new entry with the author's own function (staff may only write there)", async () => {
    const store = makeLocalStore('user-fn-1');
    const staff: Actor = {
      userId: 'user-2',
      incidentId: INCIDENT,
      role: 'staff_member',
      functionIds: ['fn-genomforande'],
    };
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <Logbook store={store} incidentId={INCIDENT} authorId="user-2" actor={staff} />
      </I18nextProvider>,
    );
    await waitFor(() => {
      expect(screen.getAllByText('Ny loggpost').length).toBeGreaterThan(0);
    });
    fireEvent.click(screen.getAllByText('Ny loggpost')[0]);
    fireEvent.change(container.querySelector('textarea')!, { target: { value: 'Funktionslogg' } });
    fireEvent.click(screen.getAllByText('Spara')[0]);
    await waitFor(() => {
      expect(screen.getAllByText('Funktionslogg').length).toBeGreaterThan(0);
    });
    const pending = await store.getPendingOutbox();
    expect(pending[0].record.functionId).toBe('fn-genomforande');
  });

  it('an entry can be corrected: new version, same place in the log, marked as changed', async () => {
    const store = new LocalStore({ userId: 'user-log-edit' });
    const payload = { category: 'info', eventTime: '2026-12-22T10:00:00.000Z', source: 'Polisen', visibility: 'incident' };
    const [old] = await seedConcurrentVersions(store, {
      entityId: 'log-old', entityType: 'log_entry', incidentId: INCIDENT, payloads: [{ ...payload, text: 'Bron stängdd' }],
    });
    await seedConcurrentVersions(store, {
      entityId: 'log-new', entityType: 'log_entry', incidentId: INCIDENT, payloads: [{ ...payload, text: 'Senare post' }],
    });
    render(
      <I18nextProvider i18n={i18n}>
        <Logbook store={store} incidentId={INCIDENT} authorId="user-1" actor={CHIEF} />
      </I18nextProvider>,
    );
    await screen.findByText('Bron stängdd');
    fireEvent.click(screen.getAllByRole('button', { name: 'Redigera' })[1]!);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText('Källa')).toHaveValue('Polisen');
    fireEvent.change(within(dialog).getByLabelText('Vad har hänt?'), { target: { value: 'Bron stängd' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Spara' }));
    const edited = await screen.findByText('Bron stängd');
    // Newest first: the corrected entry must not jump to the top.
    const later = screen.getByText('Senare post');
    expect(later.compareDocumentPosition(edited) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText(/ändrad/)).toBeInTheDocument();
    const latest = materializeOne(await store.getRecordsByEntity('log-old'), 'log-old')!.current!;
    expect(latest.payload).toEqual({ ...payload, text: 'Bron stängd' });
    expect(latest.parentIds).toEqual([old!.id]);
  });

  it('a retracted entry shows its reason, stays searchable, and the toggle hides it (D5)', async () => {
    const store = makeLocalStore('user-m16-d5');
    await seedRetracted(store, {
      entityId: 'log-d5-retracted',
      entityType: 'log_entry',
      incidentId: INCIDENT,
      payload: { text: 'Felaktig loggpost', category: 'info', eventTime: new Date().toISOString(), visibility: 'incident' },
      reason: 'Fel insats',
    });
    render(
      <I18nextProvider i18n={i18n}>
        <Logbook store={store} incidentId={INCIDENT} authorId="user-1" actor={CHIEF} />
      </I18nextProvider>,
    );
    await screen.findByText('Felaktig loggpost');
    // Searchable by its original text.
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'felaktig' } });
    expect(screen.getByText('Felaktig loggpost')).toBeInTheDocument();
    // No retract button on an already retracted entry.
    expect(screen.queryByRole('button', { name: 'Återkalla' })).toBeNull();
    await expectRetractedShownThenHidden('Felaktig loggpost', 'Fel insats');
  });

  it('retracted entry is shown struck through', async () => {
    const store = makeLocalStore('user-m16-2');
    const state = loadHlcState();
    const { record, state: next } = newRecord({
      entityId: 'entity-retract-1',
      entityType: 'log_entry',
      incidentId: INCIDENT,
      parentIds: [],
      functionId: null,
      authorId: 'user-1',
      deviceId: getDeviceId(),
      schemaVersion: 1,
      payload: {
        text: 'Post att återkalla',
        category: 'info',
        eventTime: new Date().toISOString(),
        visibility: 'incident',
      },
      createdAtClient: new Date().toISOString(),
      kind: 'put',
      state,
    });
    saveHlcState(next, getDeviceId());
    await store.ingestRemoteRecords([record]);

    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <Logbook store={store} incidentId={INCIDENT} authorId="user-1" actor={CHIEF} />
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getAllByText('Post att återkalla').length).toBeGreaterThan(0);
    });

    // Click retract on the row, enter a reason, confirm.
    const retractButtons = container.querySelectorAll('button');
    const rowRetract = Array.from(retractButtons).find(
      (b) => b.textContent === 'Återkalla',
    );
    expect(rowRetract).toBeTruthy();
    fireEvent.click(rowRetract!);

    const reasonInput = document.body.querySelector(
      'input[placeholder="Anledning"]', // the dialog is portalled to <body>
    ) as HTMLInputElement;
    fireEvent.change(reasonInput, { target: { value: 'Felinmatat' } });

    const confirms = screen.getAllByText('Återkalla');
    fireEvent.click(confirms[confirms.length - 1]);

    // The text is still there (history is kept) but struck through.
    await waitFor(() => {
      const struck = container.querySelector('.line-through');
      expect(struck).not.toBeNull();
      expect(struck!.textContent).toContain('Post att återkalla');
    });

    // The retract record went to the outbox as a new version.
    const pending = await store.getPendingOutbox();
    const retractRecord = pending.find((e) => e.record.kind === 'retract');
    expect(retractRecord).toBeTruthy();
    expect(
      (retractRecord!.record.payload as { reason: string }).reason,
    ).toBe('Felinmatat');
    // The retract names the original record as its parent.
    expect(retractRecord!.record.parentIds).toContain(record.id);
  });

  it('conflicting heads show the conflict badge and history, and merge collapses them', async () => {
    const store = makeLocalStore('user-m16-3');
    const { entityId } = await seedConflictingHeads(store);

    render(
      <I18nextProvider i18n={i18n}>
        <Logbook store={store} incidentId={INCIDENT} authorId="user-1" actor={CHIEF} />
      </I18nextProvider>,
      { wrapper: metaWrapper([member('author-0', 'Anna'), member('author-1', 'Bo')]) },
    );

    // The row displays the current head's payload (the head with the
    // greatest HLC — "Version B").
    await waitFor(() => {
      expect(screen.getAllByText('Version B').length).toBeGreaterThan(0);
    });

    // Every row has the shared Versioner button (B9).
    expect(screen.getByRole('button', { name: 'Versioner' })).toBeInTheDocument();

    // Open the conflict view via the row's Konflikt badge.
    const conflictChip = screen.getByRole('button', { name: 'Konflikt' });
    fireEvent.click(conflictChip);
    // The history is shown in the same dialog.
    expect(screen.getByTestId('entity-history')).toBeInTheDocument();

    // Banner shows both heads.
    await waitFor(() => {
      expect(screen.getAllByText('Flera versioner finns för denna entitet').length).toBeGreaterThan(0);
    });
    expect(screen.getAllByText('Anna').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Bo').length).toBeGreaterThan(0);

    // "Use this version" on the non-current head merges with all heads as parents.
    const useButtons = screen.getAllByText('Använd denna version');
    fireEvent.click(useButtons[0]);

    await waitFor(() => {
      const pending = store.getPendingOutbox().then((all) =>
        all.filter((e) => e.record.entityId === entityId && e.record.parentIds.length === 2),
      );
      return pending.then((list) => expect(list.length).toBe(1));
    });
  });
});

describe('Logbook conflict resolution permissions (B9)', () => {
  it('an observer sees the badge and history but cannot resolve', async () => {
    const store = makeLocalStore('user-m16-4');
    await seedConflictingHeads(store);
    render(
      <I18nextProvider i18n={i18n}>
        <Logbook
          store={store}
          incidentId={INCIDENT}
          authorId="user-2"
          actor={{ ...CHIEF, userId: 'user-2', role: 'observer' }}
        />
      </I18nextProvider>,
    );
    const badge = await screen.findByRole('button', { name: 'Konflikt' });
    fireEvent.click(badge);
    expect(screen.getByTestId('entity-history')).toBeInTheDocument();
    expect(screen.queryByText('Använd denna version')).not.toBeInTheDocument();
  });
});

describe('Logbook write path (B11)', () => {
  it('staff in two functions pick the function; the record is one the server accepts', async () => {
    const store = makeLocalStore('user-b11-1');
    const staff: Actor = {
      userId: 'user-2',
      incidentId: INCIDENT,
      role: 'staff_member',
      functionIds: ['fn-a', 'fn-b'],
    };
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <Logbook
          store={store}
          incidentId={INCIDENT}
          authorId="user-2"
          actor={staff}
          functions={[{ id: 'fn-a', name: 'Analys' }, { id: 'fn-b', name: 'Beta' }]}
        />
      </I18nextProvider>,
    );
    fireEvent.click(await screen.findByText('Ny loggpost'));
    fireEvent.change(screen.getByTestId('function-picker'), { target: { value: 'fn-b' } });
    fireEvent.change(container.querySelector('textarea')!, { target: { value: 'Beta-logg' } });
    fireEvent.click(screen.getAllByText('Spara')[0]);
    await screen.findByText('Beta-logg');
    const [entry] = await store.getPendingOutbox();
    expect(entry.record.functionId).toBe('fn-b');
    expect(canPushRecord(staff, entry.record, null, {})).toBe(true);
  });

  it('staff without a function see a disabled create button and a hint', async () => {
    const store = makeLocalStore('user-b11-2');
    render(
      <I18nextProvider i18n={i18n}>
        <Logbook
          store={store}
          incidentId={INCIDENT}
          authorId="user-3"
          actor={{ userId: 'user-3', incidentId: INCIDENT, role: 'staff_member', functionIds: [] }}
        />
      </I18nextProvider>,
    );
    expect(await screen.findByText('Ny loggpost')).toBeDisabled();
    expect(screen.getByTestId('write-hint')).toHaveTextContent('inte placerad i någon funktion');
  });

  it('observers see a disabled create button; retract hidden for non-authors; closed incident is read-only', async () => {
    const store = makeLocalStore('user-b11-3');
    const state = loadHlcState();
    const { record, state: next } = newRecord({
      entityId: 'e-b11', entityType: 'log_entry', incidentId: INCIDENT, parentIds: [],
      functionId: 'fn-a', authorId: 'someone-else', deviceId: getDeviceId(), schemaVersion: 1,
      payload: { text: 'Annans post', category: 'info', eventTime: new Date().toISOString(), visibility: 'incident' },
      createdAtClient: new Date().toISOString(), kind: 'put', state,
    });
    saveHlcState(next, getDeviceId());
    await store.ingestRemoteRecords([record]);
    const { rerender } = render(
      <I18nextProvider i18n={i18n}>
        <Logbook
          store={store}
          incidentId={INCIDENT}
          authorId="user-4"
          actor={{ userId: 'user-4', incidentId: INCIDENT, role: 'observer', functionIds: [] }}
        />
      </I18nextProvider>,
    );
    await screen.findByText('Annans post');
    expect(screen.getByText('Ny loggpost')).toBeDisabled();
    expect(screen.getByTestId('write-hint')).toHaveTextContent('behörighet');
    expect(screen.queryByRole('button', { name: 'Återkalla' })).not.toBeInTheDocument();

    // Staff in the same function, but not the author: still no retract.
    const staff: Actor = { userId: 'user-5', incidentId: INCIDENT, role: 'staff_member', functionIds: ['fn-a'] };
    rerender(
      <I18nextProvider i18n={i18n}>
        <Logbook store={store} incidentId={INCIDENT} authorId="user-5" actor={staff} />
      </I18nextProvider>,
    );
    expect(screen.getByText('Ny loggpost')).not.toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Återkalla' })).not.toBeInTheDocument();

    // Chief on a closed incident: read-only.
    rerender(
      <I18nextProvider i18n={i18n}>
        <Logbook store={store} incidentId={INCIDENT} authorId="user-1" actor={CHIEF} incidentStatus="closed" />
      </I18nextProvider>,
    );
    expect(screen.getByText('Ny loggpost')).toBeDisabled();
    expect(screen.getByTestId('write-hint')).toHaveTextContent('avslutad');
    expect(screen.queryByRole('button', { name: 'Återkalla' })).not.toBeInTheDocument();
  });
});
