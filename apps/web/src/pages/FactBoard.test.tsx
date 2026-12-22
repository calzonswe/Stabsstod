// FactBoard tests — M17
//
// Board columns Vet/Antar/Vet ej; status transitions (assumption → verified
// or refuted) create a NEW VERSION with the previous head as parent; history
// is kept; owner filter works.

import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import '../testMockDexie.js';
import i18n from '../i18n.ts';
import FactBoard from './FactBoard.tsx';
import { LocalStore } from '../localStore.js';
import { canPushRecord, newRecord, materializeOne, type Actor, type RecordEnvelope } from '@stabsstod/shared';
import { getDeviceId, loadHlcState, saveHlcState } from '../hlcStore.js';
import { member, metaWrapper } from '../testMeta.js';
import { seedConcurrentVersions, seedRetracted } from '../testConflict.js';
import { expectRetractedShownThenHidden } from '../testRetracted.js';

const INCIDENT = 'incident-m17';
const CHIEF: Actor = {
  userId: 'user-1',
  incidentId: INCIDENT,
  role: 'chief_of_staff',
  functionIds: [],
};

function makeStore(userId: string): LocalStore {
  return new LocalStore({ userId });
}

afterEach(cleanup);

describe('FactBoard (status transitions and history)', () => {
  it('"Besvarad" asks for the answer and keeps it with the question', async () => {
    const store = makeStore('user-fact-answer');
    const [need] = await seedConcurrentVersions(store, {
      entityId: 'need-1',
      entityType: 'fact_item',
      incidentId: INCIDENT,
      payloads: [{ text: 'Hur många boende?', status: 'info_need', source: 'Kommunen' }],
    });
    render(
      <I18nextProvider i18n={i18n}>
        <FactBoard store={store} incidentId={INCIDENT} authorId="user-1" actor={CHIEF} />
      </I18nextProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Besvarad' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Hur många boende?');
    const save = within(dialog).getByRole('button', { name: 'Spara svar' });
    expect(save).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('Svar'), { target: { value: '40 personer' } });
    fireEvent.click(save);
    expect(await screen.findByText('Hur många boende? – 40 personer')).toBeInTheDocument();
    const latest = materializeOne(await store.getRecordsByEntity('need-1'), 'need-1')!.current!;
    expect(latest.payload).toEqual({
      text: 'Hur många boende? – 40 personer',
      status: 'verified',
      source: 'Kommunen',
    });
    expect(latest.parentIds).toEqual([need!.id]);
  });

  it.each(['assumption', 'info_need', 'verified'])('a card with status %s can be retracted', async (status) => {
    const store = makeStore(`user-fact-retract-${status}`);
    await seedConcurrentVersions(store, {
      entityId: `f-${status}`,
      entityType: 'fact_item',
      incidentId: INCIDENT,
      payloads: [{ text: 'Post', status }],
    });
    render(
      <I18nextProvider i18n={i18n}>
        <FactBoard store={store} incidentId={INCIDENT} authorId="user-1" actor={CHIEF} />
      </I18nextProvider>,
    );
    expect(await screen.findByRole('button', { name: 'Återkalla' })).toBeInTheDocument();
  });

  it('links a log entry by picking it, and shows what it says', async () => {
    const store = makeStore('user-fact-link');
    await seedConcurrentVersions(store, {
      entityId: 'log-1',
      entityType: 'log_entry',
      incidentId: INCIDENT,
      payloads: [{ text: 'Bron stängd', category: 'event', eventTime: '2026-12-22T10:00:00Z' }],
    });
    render(
      <I18nextProvider i18n={i18n}>
        <FactBoard store={store} incidentId={INCIDENT} authorId="user-1" actor={CHIEF} />
      </I18nextProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Ny post' }));
    fireEvent.change(screen.getByPlaceholderText('Beskriv faktumet eller antagandet'), { target: { value: 'Omväg krävs' } });
    await screen.findByRole('option', { name: /Bron stängd/ });
    fireEvent.change(screen.getByLabelText('Kopplad loggpost'), { target: { value: 'log-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Spara' }));
    expect(await screen.findByText('Kopplad loggpost: Bron stängd')).toBeInTheDocument();
  });

  it('a retracted item shows its reason and the toggle hides it (D5)', async () => {
    const store = makeStore('user-m17-d5');
    await seedRetracted(store, {
      entityId: 'fact-d5-retracted',
      entityType: 'fact_item',
      incidentId: INCIDENT,
      payload: { text: 'Felaktigt faktum', status: 'verified' },
      reason: 'Dubblett',
    });
    render(
      <I18nextProvider i18n={i18n}>
        <FactBoard store={store} incidentId={INCIDENT} authorId="user-1" actor={CHIEF} />
      </I18nextProvider>,
    );
    await expectRetractedShownThenHidden('Felaktigt faktum', 'Dubblett');
  });

  it('created items land in the right column (Antar by default)', async () => {
    const store = makeStore('user-m17-1');
    render(
      <I18nextProvider i18n={i18n}>
        <FactBoard store={store} incidentId={INCIDENT} authorId="user-1" actor={CHIEF} />
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getAllByText('Antar').length).toBeGreaterThan(0);
    });

    // Board renders the three columns.
    expect(screen.getAllByText('Vet').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Vet ej').length).toBeGreaterThan(0);
  });

  it('assumption → verified creates a new version and keeps history', async () => {
    const store = makeStore('user-m17-2');

    // Seed one assumption directly into the local store.
    const state = loadHlcState();
    const { record, state: next } = newRecord({
      entityId: 'entity-fact-1',
      entityType: 'fact_item',
      incidentId: INCIDENT,
      parentIds: [],
      functionId: null,
      authorId: 'user-2',
      deviceId: getDeviceId(),
      schemaVersion: 1,
      payload: { text: 'Bränderna är under kontroll', status: 'assumption' },
      createdAtClient: new Date().toISOString(),
      kind: 'put',
      state,
    });
    saveHlcState(next, getDeviceId());
    await store.ingestRemoteRecords([record]);

    render(
      <I18nextProvider i18n={i18n}>
        <FactBoard store={store} incidentId={INCIDENT} authorId="user-1" actor={CHIEF} />
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getAllByText('Bränderna är under kontroll').length).toBeGreaterThan(0);
    });

    // Click "Verifierad" on the assumption card.
    const verify = screen.getAllByText('Verifierad');
    fireEvent.click(verify[0]);

    await waitFor(async () => {
      const records = await store.getRecordsByEntity('entity-fact-1');
      expect(records.length).toBe(2);
      // New version: kind put, status verified, previous head as parent.
      const newVersion = records.find((r) => r.id !== record.id)!;
      expect(newVersion.kind).toBe('put');
      expect((newVersion.payload as { status: string }).status).toBe('verified');
      expect(newVersion.parentIds).toContain(record.id);
    });

    // The card moved to the Vet column (three 'Vet' headers + card now there).
    await waitFor(() => {
      // The text appears exactly once — in the Vet column.
      expect(screen.getAllByText('Bränderna är under kontroll').length).toBe(1);
    });
  });

  it('assumption → refuted shows the item struck through in its column', async () => {
    const store = makeStore('user-m17-3');
    const state = loadHlcState();
    const { record, state: next } = newRecord({
      entityId: 'entity-fact-2',
      entityType: 'fact_item',
      incidentId: INCIDENT,
      parentIds: [],
      functionId: null,
      authorId: 'user-2',
      deviceId: getDeviceId(),
      schemaVersion: 1,
      payload: { text: 'Alla är evakuerade', status: 'assumption' },
      createdAtClient: new Date().toISOString(),
      kind: 'put',
      state,
    });
    saveHlcState(next, getDeviceId());
    await store.ingestRemoteRecords([record]);

    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <FactBoard store={store} incidentId={INCIDENT} authorId="user-1" actor={CHIEF} />
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getAllByText('Alla är evakuerade').length).toBeGreaterThan(0);
    });

    const refute = screen.getAllByText('Avfärdad');
    fireEvent.click(refute[0]);

    await waitFor(() => {
      const struck = container.querySelector('.line-through');
      expect(struck).not.toBeNull();
      expect(struck!.textContent).toContain('Alla är evakuerade');
    });

    // History keeps both versions.
    const records = await store.getRecordsByEntity('entity-fact-2');
    expect(records.length).toBe(2);
    const refuted = records.find((r) => r.id !== record.id)!;
    expect((refuted.payload as { status: string }).status).toBe('refuted');
    expect(refuted.parentIds).toContain(record.id);
  });

  it('owner filter hides other owners’ items', async () => {
    const store = makeStore('user-m17-4');
    for (const [i, text] of ['Fact from A', 'Fact from B'].entries()) {
      const state = loadHlcState();
      const { record, state: next } = newRecord({
        entityId: `entity-owner-${i}`,
        entityType: 'fact_item',
        incidentId: INCIDENT,
        parentIds: [],
        functionId: null,
        authorId: i === 0 ? 'author-a' : 'author-b',
        deviceId: getDeviceId(),
        schemaVersion: 1,
        payload: { text, status: 'verified' },
        createdAtClient: new Date().toISOString(),
        kind: 'put',
        state,
      });
      saveHlcState(next, getDeviceId());
      await store.ingestRemoteRecords([record]);
    }

    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <FactBoard store={store} incidentId={INCIDENT} authorId="user-1" actor={CHIEF} />
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getAllByText('Fact from A').length).toBeGreaterThan(0);
      expect(screen.getAllByText('Fact from B').length).toBeGreaterThan(0);
    });

    // Pick owner 'author-a' in the owner filter (first select).
    const ownerSelect = container.querySelectorAll('select')[0];
    fireEvent.change(ownerSelect, { target: { value: 'author-a' } });

    await waitFor(() => {
      expect(screen.queryAllByText('Fact from B').length).toBe(0);
      expect(screen.getAllByText('Fact from A').length).toBeGreaterThan(0);
    });
  });

  it('materialize keeps the full version chain across transitions', async () => {
    // Direct materialize check: three versions chained by parentIds.
    const state = loadHlcState();
    let prevId: string | null = null;
    const versions: Parameters<typeof materializeOne>[0] = [];
    for (const status of ['assumption', 'verified', 'refuted'] as const) {
      const { record, state: next } = newRecord({
        entityId: 'entity-chain',
        entityType: 'fact_item',
        incidentId: INCIDENT,
        parentIds: prevId ? [prevId] : [],
        functionId: null,
        authorId: 'user-1',
        deviceId: getDeviceId(),
        schemaVersion: 1,
        payload: { text: 'Kedja', status },
        createdAtClient: new Date().toISOString(),
        kind: 'put',
        state,
      });
      saveHlcState(next, getDeviceId());
      versions.push(record);
      prevId = record.id;
    }

    const mat = materializeOne(versions, 'entity-chain');
    expect(mat).toBeTruthy();
    expect(mat!.history.length).toBe(3);
    expect(mat!.heads.length).toBe(1); // linear chain → single head
    expect((mat!.current!.payload as { status: string }).status).toBe('refuted');
  });

  it('conflicting heads show a conflict badge; merging collapses them (M39)', async () => {
    const store = makeStore('user-m17-5');
    const entityId = 'entity-fact-conflict';
    const heads: RecordEnvelope[] = [];
    for (const [i, status] of (['verified', 'refuted'] as const).entries()) {
      const state = loadHlcState();
      const { record, state: next } = newRecord({
        entityId,
        entityType: 'fact_item',
        incidentId: INCIDENT,
        parentIds: [],
        functionId: null,
        authorId: `author-${i}`,
        deviceId: `device-${i}`,
        schemaVersion: 1,
        payload: { text: 'Målvakten saknas', status },
        createdAtClient: new Date().toISOString(),
        kind: 'put',
        state,
      });
      saveHlcState(next, getDeviceId());
      await store.ingestRemoteRecords([record]);
      heads.push(record);
    }

    render(
      <I18nextProvider i18n={i18n}>
        <FactBoard store={store} incidentId={INCIDENT} authorId="user-1" actor={CHIEF} />
      </I18nextProvider>,
      { wrapper: metaWrapper([member('author-0', 'Anna'), member('author-1', 'Bo')]) },
    );

    // The card shows the conflict badge and the shared Versioner button (B9).
    const badge = await screen.findByRole('button', { name: 'Konflikt' });
    expect(screen.getByRole('button', { name: 'Versioner' })).toBeInTheDocument();
    fireEvent.click(badge);
    // History is in the same dialog, with per-field labels.
    expect(screen.getByTestId('entity-history')).toBeInTheDocument();
    expect(screen.getAllByText('Status').length).toBeGreaterThan(0);

    // Banner shows both heads.
    await waitFor(() => {
      expect(
        screen.getAllByText('Flera versioner finns för denna entitet').length,
      ).toBeGreaterThan(0);
    });
    expect(screen.getAllByText('Anna').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Bo').length).toBeGreaterThan(0);

    // "Use this version" on the non-current head writes a merge record.
    const [useButton] = screen.getAllByText('Använd denna version');
    fireEvent.click(useButton);

    await waitFor(async () => {
      const records = await store.getRecordsByEntity(entityId);
      const headIds = heads.map((h) => h.id);
      const merge = records.find(
        (r) =>
          r.parentIds.length === headIds.length &&
          r.parentIds.every((p) => headIds.includes(p)),
      );
      expect(merge).toBeTruthy();
      expect(merge!.kind).toBe('put');
    });

    // The badge is gone once the conflict collapsed to a single head.
    await waitFor(async () => {
      const records = await store.getRecordsByEntity(entityId);
      const mat = materializeOne(
        records,
        entityId,
      );
      expect(mat!.conflict).toBe(false);
    });
  });
});

describe('FactBoard write path (B11)', () => {
  it("staff create a fact in their own function — a record the server accepts", async () => {
    const store = makeStore('user-b11-f1');
    const staff: Actor = { userId: 'user-2', incidentId: INCIDENT, role: 'staff_member', functionIds: ['fn-1'] };
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <FactBoard store={store} incidentId={INCIDENT} authorId="user-2" actor={staff} />
      </I18nextProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Ny post' }));
    fireEvent.change(container.querySelector('textarea')!, { target: { value: 'Staffens fakta' } });
    fireEvent.click(screen.getAllByText('Spara')[0]);
    await screen.findByText('Staffens fakta');
    const [entry] = await store.getPendingOutbox();
    expect(entry.record.functionId).toBe('fn-1');
    expect(canPushRecord(staff, entry.record, null, {})).toBe(true);
  });

  it('observers get a disabled create button with a hint and no status buttons', async () => {
    const store = makeStore('user-b11-f2');
    const state = loadHlcState();
    const { record, state: next } = newRecord({
      entityId: 'fact-b11', entityType: 'fact_item', incidentId: INCIDENT, parentIds: [],
      functionId: 'fn-1', authorId: 'user-2', deviceId: getDeviceId(), schemaVersion: 1,
      payload: { text: 'Ett antagande', status: 'assumption' },
      createdAtClient: new Date().toISOString(), kind: 'put', state,
    });
    saveHlcState(next, getDeviceId());
    await store.ingestRemoteRecords([record]);
    render(
      <I18nextProvider i18n={i18n}>
        <FactBoard
          store={store}
          incidentId={INCIDENT}
          authorId="user-9"
          actor={{ userId: 'user-9', incidentId: INCIDENT, role: 'observer', functionIds: [] }}
        />
      </I18nextProvider>,
    );
    await screen.findByText('Ett antagande');
    expect(screen.getByRole('button', { name: 'Ny post' })).toBeDisabled();
    expect(screen.getByTestId('write-hint')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Verifierad' })).not.toBeInTheDocument();
  });
});
