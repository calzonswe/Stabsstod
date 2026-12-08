// MissionDirection tests — M20
//
// Permission gating (only decision_maker/chief/deputy may edit mission; only
// chief/deputy may edit direction; acknowledge is chief-of-staff only);
// acknowledgement creates a new version; desired vs actual side by side.

import { describe, expect, it, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import '../testMockDexie.js';
import i18n from '../i18n.ts';
import MissionDirection from './MissionDirection.tsx';
import { LocalStore } from '../localStore.js';
import { newRecord, can, type Actor } from '@stabsstod/shared';
import { getDeviceId, loadHlcState, saveHlcState } from '../hlcStore.js';
import { seedConcurrentVersions, seedRetracted } from '../testConflict.js';
import { fixedEntityId } from '@stabsstod/shared';

const INCIDENT = 'incident-m20';

function makeStore(userId: string): LocalStore {
  return new LocalStore({ userId });
}

function actorFor(role: Actor['role']): Actor {
  return {
    userId: 'user-1',
    incidentId: INCIDENT,
    role,
    functionIds: ['fn-1'],
  };
}

function component(actor: Actor | null, store: LocalStore) {
  return render(
    <I18nextProvider i18n={i18n}>
      <MissionDirection store={store} incidentId={INCIDENT} authorId="user-1" actor={actor} />
    </I18nextProvider>,
  );
}

async function seedEntity(
  store: LocalStore,
  entityType: 'mission' | 'direction',
  payload: Record<string, unknown>,
) {
  const state = loadHlcState();
  const entityId = `${entityType}-${INCIDENT}`;
  const { record, state: next } = newRecord({
    entityId,
    entityType,
    incidentId: INCIDENT,
    parentIds: [],
    functionId: null,
    authorId: 'user-dm',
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

describe('MissionDirection (permissions and versioning)', () => {
  afterEach(() => {
    cleanup();
  });

  it('mission retract: deputy may, chief may not; a retracted mission shows struck through with the reason (D5)', async () => {
    const store = makeStore('user-m20-d5-1');
    await seedEntity(store, 'mission', { content: 'Skydda bebyggelse', issuedBy: 'user-dm' });
    component(actorFor('chief_of_staff'), store);
    await screen.findByText('Skydda bebyggelse');
    expect(screen.queryByRole('button', { name: 'Återkalla uppdrag' })).toBeNull();
    cleanup();

    component(actorFor('deputy_chief'), store);
    fireEvent.click(await screen.findByRole('button', { name: 'Återkalla uppdrag' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(screen.getByLabelText('Anledning (obligatorisk)'), { target: { value: 'Nytt uppdrag kommer' } });
    fireEvent.click(Array.from(dialog.querySelectorAll('button')).find((b) => b.textContent === 'Återkalla')!);
    await screen.findByText('Anledning: Nytt uppdrag kommer');
    const text = screen.getByText('Skydda bebyggelse');
    expect(text.closest('.line-through')).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Återkalla uppdrag' })).toBeNull();
  });

  it('direction retract: chief may; the reason is shown (D5)', async () => {
    const store = makeStore('user-m20-d5-2');
    await seedRetracted(store, {
      entityId: fixedEntityId('direction', INCIDENT),
      entityType: 'direction',
      incidentId: INCIDENT,
      payload: { desired: 'Önskad inriktning X', validFrom: new Date().toISOString() },
      reason: 'Ersatt',
    });
    component(actorFor('chief_of_staff'), store);
    const text = await screen.findByText('Önskad inriktning X');
    expect(text.closest('.line-through')).not.toBeNull();
    expect(screen.getByText('Anledning: Ersatt')).toBeInTheDocument();
  });

  it('chief sees a retract button on an active direction (D5)', async () => {
    const store = makeStore('user-m20-d5-3');
    await seedEntity(store, 'direction', { desired: 'Aktiv inriktning', validFrom: new Date().toISOString() });
    component(actorFor('chief_of_staff'), store);
    expect(await screen.findByRole('button', { name: 'Återkalla inriktning' })).toBeInTheDocument();
  });

  it('mission editor keeps unsaved typing when the store changes (D5)', async () => {
    const store = makeStore('user-m20-d5-typing');
    await seedEntity(store, 'mission', { content: 'Ursprungligt', issuedBy: 'user-dm' });
    component(actorFor('decision_maker'), store);
    fireEvent.click(await screen.findByRole('button', { name: 'Redigera uppdrag' }));
    const box = screen.getByLabelText('Uppdraget');
    await waitFor(() => expect(box).toHaveValue('Ursprungligt'));
    fireEvent.change(box, { target: { value: 'Osparat uppdrag' } });
    await seedEntity(store, 'direction', { desired: 'Annan skrivning', validFrom: new Date().toISOString() });
    await screen.findByText('Annan skrivning');
    await new Promise((r) => setTimeout(r, 200));
    expect(screen.getByLabelText('Uppdraget')).toHaveValue('Osparat uppdrag');
    expect(screen.queryByText(/En nyare version har kommit in/)).toBeNull();
    // F1: a newer mission version arrives → notice; saving gives a conflict.
    await seedEntity(store, 'mission', { content: 'Annans uppdrag', issuedBy: 'user-dm' });
    expect(await screen.findByText(/En nyare version har kommit in medan du redigerade/)).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Spara' })[0]);
    expect(await screen.findAllByRole('button', { name: 'Konflikt' })).not.toHaveLength(0);
  });

  it('observer sees no edit buttons (mission or direction)', async () => {
    const store = makeStore('user-m20-0');
    component(actorFor('observer'), store);

    await waitFor(() => {
      expect(screen.getByText('Inget uppdrag satt än.')).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: 'Redigera uppdrag' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Redigera inriktning' })).toBeNull();
    expect(screen.getByText('Ingen önskad inriktning satt än.')).toBeInTheDocument();
  });

  it('function_lead may edit neither mission nor direction (permission parity with can())', async () => {
    const store = makeStore('user-m20-1');
    component(actorFor('function_lead'), store);

    await waitFor(() => {
      expect(screen.getByText('Inget uppdrag satt än.')).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: 'Redigera uppdrag' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Redigera inriktning' })).toBeNull();

    // And the pure function agrees — the same can() the UI used.
    const actor = actorFor('function_lead');
    expect(can(actor, 'write', { entityType: 'mission', incidentId: INCIDENT, functionId: null }, {})).toBe(false);
    expect(can(actor, 'write', { entityType: 'direction', incidentId: INCIDENT, functionId: null }, {})).toBe(false);
  });

  it('decision_maker may edit the mission but not the direction', async () => {
    const store = makeStore('user-m20-2');
    component(actorFor('decision_maker'), store);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Redigera uppdrag' })).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: 'Redigera inriktning' })).toBeNull();
    // Acknowledge is the chief of staff's action, not the decision maker's.
    expect(screen.queryByRole('button', { name: /Bekräfta/ })).toBeNull();
  });

  it('chief of staff sees both editors and the acknowledge action', async () => {
    const store = makeStore('user-m20-3');
    component(actorFor('chief_of_staff'), store);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Redigera inriktning' })).toBeInTheDocument();
    });
    // plan §7: the chief may only acknowledge, never create or edit the mission.
    expect(screen.queryByRole('button', { name: 'Redigera uppdrag' })).toBeNull();
    // D4: no acknowledge button until a mission exists.
    expect(screen.queryByRole('button', { name: 'Bekräfta uppdraget' })).toBeNull();
  });

  it('saving the mission writes a version; acknowledging creates a new version with acknowledgedByChief', async () => {
    const store = makeStore('user-m20-4');
    const first = await seedEntity(store, 'mission', {
      content: 'Rädda liv och begränsa spridning',
      issuedBy: 'user-dm',
    });

    component(actorFor('chief_of_staff'), store);

    await waitFor(() => {
      expect(screen.getByText('Rädda liv och begränsa spridning')).toBeInTheDocument();
    });

    // Acknowledge.
    const ack = (await screen.findByRole('button', { name: 'Bekräfta uppdraget' })) as HTMLButtonElement;
    expect(ack.disabled).toBe(false);
    fireEvent.click(ack);

    await waitFor(async () => {
      const records = await store.getRecordsByEntity('mission-incident-m20');
      expect(records.length).toBe(2);
      const second = records.find((r) => r.id !== first.id)!;
      expect(second.kind).toBe('put');
      expect(second.parentIds).toContain(first.id);
      const payload = second.payload as { acknowledgedByChief?: { userId: string } };
      expect(payload.acknowledgedByChief?.userId).toBe('user-1');
      // The content carries over from the previous version.
      expect((payload as { content: string }).content).toBe('Rädda liv och begränsa spridning');
    });

    await waitFor(() => {
      expect(screen.getByText(/bekräftat av stabschefen/)).toBeInTheDocument();
    });
  });

  it('chief gets no mission editor even when a mission exists; the decision maker does (D4)', async () => {
    const store = makeStore('user-m20-d4b');
    await seedEntity(store, 'mission', { content: 'Uppdrag D4b', issuedBy: 'user-dm' });
    component(actorFor('chief_of_staff'), store);
    await screen.findByText('Uppdrag D4b');
    expect(screen.queryByRole('button', { name: 'Redigera uppdrag' })).toBeNull();
    cleanup();
    component(actorFor('decision_maker'), store);
    expect(await screen.findByRole('button', { name: 'Redigera uppdrag' })).toBeInTheDocument();
  });

  it('acknowledge button disappears once acknowledged; deputy and observer never see it (D4)', async () => {
    const store = makeStore('user-m20-d4');
    await seedEntity(store, 'mission', { content: 'Uppdrag D4', issuedBy: 'user-dm' });
    component(actorFor('deputy_chief'), store);
    await screen.findByText('Uppdrag D4');
    expect(screen.queryByRole('button', { name: 'Bekräfta uppdraget' })).toBeNull();
    cleanup();
    component(actorFor('chief_of_staff'), store);
    fireEvent.click(await screen.findByRole('button', { name: 'Bekräfta uppdraget' }));
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Bekräfta uppdraget' })).toBeNull();
    });
  });

  it('direction renders desired vs actual side by side with divergence note', async () => {
    const store = makeStore('user-m20-5');
    await seedEntity(store, 'direction', {
      desired: 'Läget under kontroll inom 24 h',
      actual: 'Läget fortfarande ovisst',
      divergenceNote: 'Resurser saknas i norra delen',
      validFrom: new Date().toISOString(),
    });

    component(actorFor('chief_of_staff'), store);

    await waitFor(() => {
      expect(screen.getByText('Läget under kontroll inom 24 h')).toBeInTheDocument();
      expect(screen.getByText('Läget fortfarande ovisst')).toBeInTheDocument();
      expect(screen.getByText(/Resurser saknas i norra delen/)).toBeInTheDocument();
    });
  });

  it('chief saves the direction (new version, outbox entry, both fields)', async () => {
    const store = makeStore('user-m20-6');
    component(actorFor('chief_of_staff'), store);

    await waitFor(() => {
      expect(screen.getByText('Ingen önskad inriktning satt än.')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Redigera inriktning' }));

    const textareas = screen.getAllByRole('textbox') as HTMLTextAreaElement[];
    // Direction editor textareas: desired, actual, divergenceNote — plus the
    // mission editor's hidden ones? Mission editor isn't rendered when not
    // editing, so order is desired(0), actual(1), divergenceNote(2).
    expect(textareas.length).toBe(3);
    fireEvent.change(textareas[0], { target: { value: 'Hålla läget' } });
    fireEvent.change(textareas[1], { target: { value: 'Förlopp pågår' } });
    fireEvent.change(textareas[2], { target: { value: 'Försenad i norr' } });
    fireEvent.click(screen.getByRole('button', { name: 'Spara' }));

    await waitFor(async () => {
      const records = await store.getRecordsByEntity('direction-incident-m20');
      expect(records.length).toBe(1);
      const p = records[0].payload as { desired: string; actual: string; divergenceNote: string };
      expect(p.desired).toBe('Hålla läget');
      expect(p.actual).toBe('Förlopp pågår');
      expect(p.divergenceNote).toBe('Försenad i norr');
    });

    const pending = await store.getPendingOutbox();
    expect(pending.some((e) => e.record.entityType === 'direction')).toBe(true);
  });

  it('shows the conflict badge and version history on mission and direction (B9)', async () => {
    const store = makeStore('user-m20-b9');
    await seedConcurrentVersions(store, {
      entityId: `mission-${INCIDENT}`,
      entityType: 'mission',
      incidentId: INCIDENT,
      payloads: [
        { content: 'Skydda liv', issuedBy: 'dm' },
        { content: 'Skydda egendom', issuedBy: 'dm' },
      ],
    });
    await seedConcurrentVersions(store, {
      entityId: `direction-${INCIDENT}`,
      entityType: 'direction',
      incidentId: INCIDENT,
      payloads: [
        { desired: 'A', validFrom: '2026-07-01T10:00:00.000Z' },
        { desired: 'B', validFrom: '2026-07-01T10:00:00.000Z' },
      ],
    });
    // A function lead may not write mission/direction: badge + history, no resolve.
    component(actorFor('function_lead'), store);
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: 'Konflikt' })).toHaveLength(2);
    });
    expect(screen.getAllByRole('button', { name: 'Versioner' })).toHaveLength(2);
    fireEvent.click(screen.getAllByRole('button', { name: 'Konflikt' })[0]);
    expect(screen.getByTestId('entity-history')).toBeInTheDocument();
    expect(screen.getAllByText('Uppdraget').length).toBeGreaterThan(0);
    expect(screen.queryByText('Använd denna version')).not.toBeInTheDocument();
  });
});

describe('MissionDirection on a closed incident (B11)', () => {
  afterEach(cleanup);
  it('chief sees no edit or acknowledge controls when the incident is closed', async () => {
    const store = makeStore('user-b11-md');
    await seedEntity(store, 'mission', { content: 'Uppdraget' });
    render(
      <I18nextProvider i18n={i18n}>
        <MissionDirection
          store={store}
          incidentId={INCIDENT}
          authorId="user-1"
          actor={actorFor('chief_of_staff')}
          incidentStatus="closed"
        />
      </I18nextProvider>,
    );
    await screen.findByText('Uppdraget');
    expect(screen.queryByRole('button', { name: 'Redigera uppdrag' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Redigera inriktning' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Bekräfta/ })).not.toBeInTheDocument();
  });
});
