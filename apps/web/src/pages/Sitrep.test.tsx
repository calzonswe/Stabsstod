// Sitrep tests — plan.md §10 / M35.
//
// Renders the sitrep print view from seeded local records and verifies
// section selection, printing controls, and save persistence.

import { describe, expect, it, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router-dom';
import '../testMockDexie.js';
import i18n from '../i18n.ts';
import { Sitrep } from './Sitrep.tsx';
import { LocalStore } from '../localStore.js';
import { canPushRecord, newRecord, EntityType, type Actor, type RecordEnvelope } from '@stabsstod/shared';
import { getDeviceId, loadHlcState, saveHlcState } from '../hlcStore.js';

const INCIDENT = 'incident-sitrep';
const NOW = new Date('2026-11-14T12:00:00Z').toISOString();

function makeStore(userId: string): LocalStore {
  return new LocalStore({ userId });
}

async function seed(
  store: LocalStore,
  entityId: string,
  entityType: EntityType,
  payload: unknown,
  functionId: string | null = null,
): Promise<RecordEnvelope> {
  const state = loadHlcState();
  const { record, state: next } = newRecord({
    entityId,
    entityType,
    incidentId: INCIDENT,
    parentIds: [],
    functionId,
    authorId: 'user-sitrep',
    deviceId: getDeviceId(),
    schemaVersion: 1,
    payload,
    createdAtClient: NOW,
    kind: 'put',
    state,
  });
  saveHlcState(next, getDeviceId());
  await store.ingestRemoteRecords([record]);
  return record;
}

const CHIEF: Actor = { userId: 'user-sitrep', incidentId: INCIDENT, role: 'chief_of_staff', functionIds: [] };

function renderSitrep(store: LocalStore, actor: Actor | null = CHIEF, incidentStatus?: string) {
  return render(
    <I18nextProvider i18n={i18n}>
      <MemoryRouter>
        <Sitrep
          store={store}
          incidentId={INCIDENT}
          authorId={actor?.userId ?? 'user-sitrep'}
          actor={actor}
          incidentStatus={incidentStatus}
        />
      </MemoryRouter>
    </I18nextProvider>,
  );
}

describe('Sitrep (M35)', () => {
  afterEach(() => {
    cleanup();
  });

  it('shows a real date after "Genererad" (no raw {{date}}) (D4)', async () => {
    renderSitrep(makeStore('user-sitrep-d4'));
    const el = await screen.findByText(/Genererad \d{4}-\d{2}-\d{2}/);
    expect(el.textContent).not.toContain('{{');
  });

  it('shows task and timeline times in local time, not raw UTC', async () => {
    const store = makeStore('user-sitrep-times');
    await seed(store, 'task-t', EntityType.task, {
      title: 'Spärra av Storgatan',
      due: '2026-12-22T17:00:00.000Z',
      priority: 'high',
      status: 'todo',
      reportForm: 'none',
    });
    await seed(store, 'event-t', EntityType.timelineEvent, {
      title: 'Presskonferens',
      time: '2026-12-22T19:00:00.000Z',
      type: 'external',
      scope: 'external',
    });
    renderSitrep(store);
    expect(await screen.findByText(/Förfaller 2026-12-22 18:00/)).toBeInTheDocument();
    expect(screen.getByText('2026-12-22 20:00')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/T\d{2}:\d{2}:\d{2}/);
  });

  it('names the function a decision is needed by, not as a deadline', async () => {
    const store = makeStore('user-sitrep-needed');
    await seed(store, 'request-n', EntityType.decisionRequest, {
      question: 'Evakuera?',
      options: [{ title: 'Ja', pros: [], cons: [] }],
      neededBy: 'fn-1',
      status: 'open',
    });
    render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter>
          <Sitrep
            store={store}
            incidentId={INCIDENT}
            authorId="user-sitrep"
            actor={CHIEF}
            functions={[{ id: 'fn-1', name: 'Säkerhet' }]}
          />
        </MemoryRouter>
      </I18nextProvider>,
    );
    expect(await screen.findByText(/Behövs av Säkerhet/)).toBeInTheDocument();
    expect(screen.queryByText(/Senast/)).toBeNull();
  });

  it('renders section selection with all sections checked by default', async () => {
    const store = makeStore('user-sitrep-1');
    renderSitrep(store);

    await waitFor(() => expect(screen.getByText('Avsnitt')).toBeInTheDocument());
    // All 9 sections should be checked.
    const checkboxes = screen.getAllByRole('checkbox');
    expect(checkboxes).toHaveLength(9);
    checkboxes.forEach((cb) => expect(cb).toBeChecked());
  });

  it('renders mission section from seeded records', async () => {
    const store = makeStore('user-sitrep-2');
    await seed(store, 'mission-1', EntityType.mission, {
      content: 'Skydda befintlig bebyggelse',
      staffShouldDo: 'Etablera avspärrningar',
      staffShouldNotDo: 'Gå in i farozonen',
      deadline: '2026-11-15T08:00:00Z',
      issuedBy: 'user-chief',
    });
    renderSitrep(store);

    // Wait for the mission content to load from the local store.
    await waitFor(() => expect(screen.getByText('Skydda befintlig bebyggelse')).toBeInTheDocument());
    expect(screen.getByText('Etablera avspärrningar')).toBeInTheDocument();
  });

  it('shows records pulled after the page opened without waiting for a poll (D5)', async () => {
    const store = makeStore('user-sitrep-fresh');
    renderSitrep(store);
    await screen.findByText('Avsnitt');
    await seed(store, 'mission-fresh', EntityType.mission, {
      content: 'Nytt uppdrag efter öppning',
      issuedBy: 'user-chief',
    });
    // Default waitFor timeout (1 s) is well under the old 5 s poll.
    await waitFor(() => expect(screen.getByText('Nytt uppdrag efter öppning')).toBeInTheDocument());
  });

  it('toggling a section off hides it', async () => {
    const store = makeStore('user-sitrep-3');
    await seed(store, 'mission-1', EntityType.mission, {
      content: 'Skydda befintlig bebyggelse',
      staffShouldDo: 'Etablera avspärrningar',
      staffShouldNotDo: 'Gå in i farozonen',
      deadline: null,
      issuedBy: 'user-chief',
    });
    renderSitrep(store);

    await waitFor(() => expect(screen.getByText('Skydda befintlig bebyggelse')).toBeInTheDocument());

    // Uncheck "Uppdrag" (mission).
    const missionCheckbox = screen.getByRole('checkbox', { name: 'Uppdrag' });
    expect(missionCheckbox).toBeChecked();
    fireEvent.click(missionCheckbox);

    await waitFor(() => {
      expect(screen.queryByText('Skydda befintlig bebyggelse')).not.toBeInTheDocument();
    });
  });

  it('saving creates a sitrep record in the local store', async () => {
    const store = makeStore('user-sitrep-4');
    renderSitrep(store);

    await waitFor(() => expect(screen.getByText('Spara')).toBeInTheDocument());
    const saveButton = screen.getByText('Spara');
    fireEvent.click(saveButton);

    await waitFor(() => expect(screen.getByText('Sparad')).toBeInTheDocument());

    const sitrepRecords = await store.getRecordsByEntity(`sitrep-${INCIDENT}`);
    expect(sitrepRecords.length).toBe(1);
    expect(sitrepRecords[0].entityType).toBe('sitrep');
    const payload = sitrepRecords[0].payload as {
      title: string;
      sections: string[];
      snapshot: Record<string, unknown>;
    };
    expect(payload.sections).toContain('mission');
    expect(payload.snapshot.mission).toBeDefined();
  });
});

describe('Sitrep write path (B11)', () => {
  afterEach(cleanup);

  it("staff save the sitrep for their own function — a record the server accepts", async () => {
    const store = makeStore('user-sitrep-b11');
    const staff: Actor = { userId: 'user-2', incidentId: INCIDENT, role: 'staff_member', functionIds: ['fn-1'] };
    renderSitrep(store, staff);
    fireEvent.click(await screen.findByText('Spara'));
    await screen.findByText('Sparad');
    const [entry] = await store.getPendingOutbox();
    expect(entry.record.functionId).toBe('fn-1');
    expect(canPushRecord(staff, entry.record, null, {})).toBe(true);
  });

  it('observers: save disabled with a hint', async () => {
    const store = makeStore('user-sitrep-b11-2');
    renderSitrep(store, { userId: 'user-9', incidentId: INCIDENT, role: 'observer', functionIds: [] });
    expect(await screen.findByText('Spara')).toBeDisabled();
    expect(screen.getByTestId('write-hint')).toBeInTheDocument();
  });
});
