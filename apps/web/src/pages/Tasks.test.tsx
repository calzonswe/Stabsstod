// Tasks tests — M22
//
// Permission edge cases (observer no UI; staff_member may only propose for
// own function and cannot move; function_lead manages any function),
// overdue highlighting, subtask marker, stabsarbetsplan per-function view,
// status move = new version.

import { describe, expect, it, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import '../testMockDexie.js';
import i18n from '../i18n.ts';
import Tasks from './Tasks.tsx';
import { LocalStore } from '../localStore.js';
import { canPushRecord, existingVersionOf, newRecord, type Actor } from '@stabsstod/shared';
import { getDeviceId, loadHlcState, saveHlcState } from '../hlcStore.js';
import { seedConcurrentVersions, seedRetracted } from '../testConflict.js';
import { expectRetractedShownThenHidden } from '../testRetracted.js';

const INCIDENT = 'incident-m22';
const FUNCTIONS = [
  { id: 'fn-1', name: 'Logistik' },
  { id: 'fn-2', name: 'Fakta' },
];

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
      <Tasks
        store={store}
        incidentId={INCIDENT}
        authorId="user-1"
        actor={actor}
        functions={FUNCTIONS}
      />
    </I18nextProvider>,
  );
}

async function seedTask(
  store: LocalStore,
  entityId: string,
  payload: Record<string, unknown>,
  /** The record's function (the writer's); default: the assignee function. */
  functionId: string | null = (payload.assigneeFunctionId as string) ?? null,
) {
  const state = loadHlcState();
  const { record, state: next } = newRecord({
    entityId,
    entityType: 'task',
    incidentId: INCIDENT,
    parentIds: [],
    functionId,
    authorId: 'user-lead',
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

const taskPayload = {
  title: 'Beställ vattenprover',
  description: 'Ta prover från brunn 2.',
  assigneeFunctionId: 'fn-1',
  priority: 'normal' as const,
  status: 'todo' as const,
  reportForm: 'none' as const,
};

describe('Tasks (M22)', () => {
  afterEach(() => {
    cleanup();
  });

  it('observer sees the board but no create button and no enabled moves', async () => {
    const store = new LocalStore({ userId: 'user-m22-0' });
    await seedTask(store, 'task-0', taskPayload);
    component(actorFor('observer'), store);

    await waitFor(() => {
      expect(screen.getByText('Beställ vattenprover')).toBeInTheDocument();
    });
    // B11: disabled with a hint rather than hidden.
    expect(screen.getByRole('button', { name: 'Ny uppgift' })).toBeDisabled();
    expect(screen.getByTestId('write-hint')).toBeInTheDocument();
    const selects = screen.getAllByRole('combobox');
    // First combobox is the function filter; the rest are status selects.
    for (const s of selects.slice(1)) {
      expect((s as HTMLSelectElement).disabled).toBe(true);
    }
  });

  it('staff_member may move own-function tasks but not tasks of another function (§7)', async () => {
    const store = new LocalStore({ userId: 'user-m22-1' });
    await seedTask(store, 'task-1', taskPayload);
    await seedTask(store, 'task-1b', { ...taskPayload, title: 'Annans uppgift', assigneeFunctionId: 'fn-2' });
    component(actorFor('staff_member'), store);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Ny uppgift' })).toBeInTheDocument();
    });
    await screen.findByText('Annans uppgift');
    const selectFor = (title: string) =>
      screen.getByText(title).closest('div.border')!.querySelector('select') as HTMLSelectElement;
    expect(selectFor('Beställ vattenprover').disabled).toBe(false);
    expect(selectFor('Annans uppgift').disabled).toBe(true);
  });

  it('function_lead may move a task of their function assigned to any function', async () => {
    const store = new LocalStore({ userId: 'user-m22-2' });
    // Written by the lead's own function (fn-1), assigned to fn-2.
    await seedTask(
      store,
      'task-2',
      { ...taskPayload, title: 'Uppdater lägesbild', assigneeFunctionId: 'fn-2' },
      'fn-1',
    );
    component(actorFor('function_lead'), store);

    await waitFor(() => {
      expect(screen.getByText('Uppdater lägesbild')).toBeInTheDocument();
    });
    const selects = screen.getAllByRole('combobox');
    expect((selects[selects.length - 1] as HTMLSelectElement).disabled).toBe(false);
  });

  it('creating a task via the form writes a proposed task record for the own function', async () => {
    const store = new LocalStore({ userId: 'user-m22-3' });
    component(actorFor('staff_member'), store);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Ny uppgift' })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Ny uppgift' }));
    fireEvent.change(screen.getByPlaceholderText('Vad ska göras?'), {
      target: { value: 'Boka labb för prover' },
    });
    // staff_member: status forced to 'proposed' (plan.md §7).
    fireEvent.click(screen.getByRole('button', { name: 'Spara' }));

    await waitFor(async () => {
      const all = await store.getRecordsByIncident(INCIDENT);
      const task = all.find((r) => r.entityType === 'task');
      expect(task).toBeDefined();
      const p = task!.payload as {
        title: string;
        status: string;
        assigneeFunctionId: string;
        priority: string;
        reportForm: string;
      };
      expect(p.title).toBe('Boka labb för prover');
      expect(p.status).toBe('proposed');
      expect(p.assigneeFunctionId).toBe('fn-1');
      expect(p.priority).toBe('normal');
      expect(p.reportForm).toBe('none');
    });
  });

  it('moving a task writes a new version with the new status', async () => {
    const store = new LocalStore({ userId: 'user-m22-4' });
    const first = await seedTask(store, 'task-4', taskPayload);
    component(actorFor('function_lead'), store);

    await waitFor(() => {
      expect(screen.getByText('Beställ vattenprover')).toBeInTheDocument();
    });
    const selects = screen.getAllByRole('combobox');
    const statusSelect = selects[selects.length - 1] as HTMLSelectElement;
    fireEvent.change(statusSelect, { target: { value: 'doing' } });

    await waitFor(async () => {
      const records = await store.getRecordsByEntity('task-4');
      expect(records.length).toBe(2);
      const second = records.find((r) => r.id !== first.id)!;
      expect(second.parentIds).toContain(first.id);
      expect((second.payload as { status: string }).status).toBe('doing');
      // The payload otherwise carries over.
      expect((second.payload as { title: string }).title).toBe('Beställ vattenprover');
    });
  });

  it('overdue task is highlighted with the overdue marker', async () => {
    const store = new LocalStore({ userId: 'user-m22-5' });
    await seedTask(store, 'task-5', {
      ...taskPayload,
      title: 'Skicka in rapport',
      due: '2026-01-01T00:00:00Z',
    });
    component(actorFor('function_lead'), store);

    await waitFor(() => {
      expect(screen.getByText('Skicka in rapport')).toBeInTheDocument();
    });
    expect(screen.getByText(/Förfallen/)).toBeInTheDocument();
  });

  it('per-function view is the stabsarbetsplan (assignee, deadline, report form)', async () => {
    const store = new LocalStore({ userId: 'user-m22-6' });
    await seedTask(store, 'task-6', {
      ...taskPayload,
      title: 'Verifiera brunnsvatten',
      assigneeFunctionId: 'fn-2',
      due: '2027-01-01T12:00:00Z',
      reportForm: 'oral',
    });
    component(actorFor('function_lead'), store);

    await waitFor(() => {
      expect(screen.getByText('Verifiera brunnsvatten')).toBeInTheDocument();
    });

    const filter = screen.getAllByRole('combobox')[0] as HTMLSelectElement;
    fireEvent.change(filter, { target: { value: 'fn-2' } });

    await waitFor(() => {
      expect(screen.getByText('Stabsarbetsplan')).toBeInTheDocument();
      expect(screen.getByText(/Muntlig/)).toBeInTheDocument();
    });
  });

  it('subtask shows a link to its parent task', async () => {
    const store = new LocalStore({ userId: 'user-m22-7' });
    await seedTask(store, 'task-7-parent', {
      ...taskPayload,
      title: 'Hämta prover',
    });
    await seedTask(store, 'task-7-child', {
      ...taskPayload,
      title: 'Boka labb',
      parentTaskId: 'task-7-parent',
    });
    component(actorFor('function_lead'), store);

    await waitFor(() => {
      expect(screen.getByText(/↳ Hämta prover · Boka labb/)).toBeInTheDocument();
    });
  });

  it('shows the conflict badge and version history on a task (B9)', async () => {
    const store = new LocalStore({ userId: 'user-m22-b9' });
    await seedConcurrentVersions(store, {
      entityId: 'task-b9',
      entityType: 'task',
      incidentId: INCIDENT,
      functionId: 'fn-1',
      payloads: [taskPayload, { ...taskPayload, priority: 'high' }],
    });
    component(actorFor('function_lead'), store);
    const badge = await screen.findByRole('button', { name: 'Konflikt' });
    expect(screen.getByRole('button', { name: 'Versioner' })).toBeInTheDocument();
    fireEvent.click(badge);
    expect(screen.getByTestId('entity-history')).toBeInTheDocument();
    expect(screen.getAllByText('Prioritet').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Använd denna version').length).toBe(1);
  });

  it('the chief retracts a task with a reason; it stays struck through (D5)', async () => {
    const store = new LocalStore({ userId: 'user-m22-d5-retract' });
    await seedTask(store, 'task-d5-retract', { ...taskPayload, title: 'Uppgift att återkalla' });
    component(actorFor('chief_of_staff'), store);
    await screen.findByText('Uppgift att återkalla');
    fireEvent.click(screen.getByRole('button', { name: 'Återkalla' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(screen.getByLabelText('Anledning (obligatorisk)'), { target: { value: 'Dubblett' } });
    fireEvent.click(Array.from(dialog.querySelectorAll('button')).find((b) => b.textContent === 'Återkalla')!);
    await waitFor(async () => {
      const recs = await store.getRecordsByEntity('task-d5-retract');
      expect(recs.find((r) => r.kind === 'retract')?.payload).toEqual({ reason: 'Dubblett' });
    });
    await screen.findByText('Anledning: Dubblett');
    // A retracted task can no longer be moved or retracted.
    expect(screen.queryByRole('button', { name: 'Återkalla' })).toBeNull();
    await expectRetractedShownThenHidden('Uppgift att återkalla', 'Dubblett');
  });

  it('a staff member gets no retract button on a task someone else wrote (D5)', async () => {
    const store = new LocalStore({ userId: 'user-m22-d5-foreign' });
    await seedRetracted(store, {
      entityId: 'task-d5-other',
      entityType: 'task',
      incidentId: INCIDENT,
      functionId: 'fn-1',
      authorId: 'someone-else',
      payload: { ...taskPayload, title: 'Annans återkallade' },
      reason: 'Fel',
    });
    await seedTask(store, 'task-d5-foreign', { ...taskPayload, title: 'Annans uppgift' });
    component({ ...actorFor('staff_member'), userId: 'user-staff' }, store);
    await screen.findByText('Annans uppgift');
    expect(screen.queryByRole('button', { name: 'Återkalla' })).toBeNull();
  });

  it('a retract-vs-edit conflict stays visible with the badge (B9 fix round 1)', async () => {
    const store = new LocalStore({ userId: 'user-m22-b9-retract' });
    const entityId = 'task-b9-retract';
    const base = await seedTask(store, entityId, taskPayload);
    // Device A edits, device B retracts — both on top of the same version;
    // the retraction is written last, so it is the current head.
    const write = async (kind: 'put' | 'retract', payload: unknown, deviceId: string) => {
      const { record, state } = newRecord({
        entityId,
        entityType: 'task',
        incidentId: INCIDENT,
        parentIds: [base.id],
        functionId: 'fn-1',
        authorId: 'user-lead',
        deviceId,
        schemaVersion: 1,
        payload,
        createdAtClient: new Date().toISOString(),
        kind,
        state: loadHlcState(),
      });
      saveHlcState(state, getDeviceId());
      await store.ingestRemoteRecords([record]);
    };
    await write('put', { ...taskPayload, title: 'Beställ fler vattenprover' }, 'dev-a');
    await write('retract', { reason: 'Dubblett' }, 'dev-b');

    component(actorFor('chief_of_staff'), store);
    const badge = await screen.findByRole('button', { name: 'Konflikt' });
    // Displayed with the edited (put) version.
    expect(screen.getAllByText(/Beställ fler vattenprover/).length).toBeGreaterThan(0);
    fireEvent.click(badge);
    // Both choices offered to the chief: keep the edit or keep the retraction.
    expect(screen.getByText(/Återkallad/)).toBeInTheDocument();
  });
});

describe('Tasks write path (B11)', () => {
  afterEach(cleanup);

  it('staff: a todo task for their own function; the record is in their function and accepted by the server', async () => {
    const store = new LocalStore({ userId: 'user-b11-t1' });
    const staff: Actor = { ...actorFor('staff_member'), functionIds: ['fn-2'] };
    component(staff, store);
    fireEvent.click(await screen.findByRole('button', { name: 'Ny uppgift' }));
    const assignee = screen.getByRole('combobox', { name: 'Ansvarig funktion' }) as HTMLSelectElement;
    expect(assignee.value).toBe('fn-2');
    fireEvent.change(screen.getByRole('combobox', { name: 'Status' }), { target: { value: 'todo' } });
    fireEvent.change(screen.getByPlaceholderText('Vad ska göras?'), { target: { value: 'Min uppgift' } });
    fireEvent.click(screen.getByRole('button', { name: 'Spara' }));
    await waitFor(async () => expect((await store.getPendingOutbox()).length).toBe(1));
    const [entry] = await store.getPendingOutbox();
    expect(entry.record.functionId).toBe('fn-2');
    expect((entry.record.payload as { status: string }).status).toBe('todo');
    expect(canPushRecord(staff, entry.record, null, {})).toBe(true);
  });

  it('staff: to another function only a proposed task (no status choice), written in their own function', async () => {
    const store = new LocalStore({ userId: 'user-b11-t3' });
    const staff: Actor = { ...actorFor('staff_member'), functionIds: ['fn-2'] };
    component(staff, store);
    fireEvent.click(await screen.findByRole('button', { name: 'Ny uppgift' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Ansvarig funktion' }), { target: { value: 'fn-1' } });
    expect(screen.queryByRole('combobox', { name: 'Status' })).toBeNull();
    fireEvent.change(screen.getByPlaceholderText('Vad ska göras?'), { target: { value: 'Förslag' } });
    fireEvent.click(screen.getByRole('button', { name: 'Spara' }));
    await waitFor(async () => expect((await store.getPendingOutbox()).length).toBe(1));
    const [entry] = await store.getPendingOutbox();
    expect(entry.record.functionId).toBe('fn-2');
    expect(entry.record.payload).toMatchObject({ assigneeFunctionId: 'fn-1', status: 'proposed' });
    expect(canPushRecord(staff, entry.record, null, {})).toBe(true);
  });

  it('staff without a function: create disabled, "not placed in a function" hint', async () => {
    const store = new LocalStore({ userId: 'user-b11-t2' });
    component({ ...actorFor('staff_member'), functionIds: [] }, store);
    expect(await screen.findByRole('button', { name: 'Ny uppgift' })).toBeDisabled();
    expect(screen.getByTestId('write-hint')).toHaveTextContent('inte placerad i någon funktion');
  });
});

describe('Tasks — the assignee function may move a task (B11 fix round 2)', () => {
  afterEach(cleanup);

  it("staff of the assignee function move the chief's task (functionId null); the version keeps functionId and is accepted", async () => {
    const store = new LocalStore({ userId: 'user-b11-r2-1' });
    const seeded = await seedTask(store, 'task-chief', { ...taskPayload, title: 'Chefens uppgift' }, null);
    const staff = actorFor('staff_member'); // fn-1 = assignee
    component(staff, store);
    await screen.findByText('Chefens uppgift');
    const select = screen.getByText('Chefens uppgift').closest('div.border')!.querySelector('select') as HTMLSelectElement;
    expect(select.disabled).toBe(false);
    fireEvent.change(select, { target: { value: 'doing' } });
    await waitFor(async () => expect((await store.getPendingOutbox()).length).toBe(1));
    const [entry] = await store.getPendingOutbox();
    expect(entry.record.functionId).toBeNull();
    expect((entry.record.payload as { status: string }).status).toBe('doing');
    // Judged as the server does: against the existing (chief's) version.
    expect(canPushRecord(staff, entry.record, null, { existing: existingVersionOf(seeded) })).toBe(true);
    expect(canPushRecord(staff, entry.record, null, {})).toBe(false); // as a create: rejected
  });

  it('staff of an unrelated function cannot move it', async () => {
    const store = new LocalStore({ userId: 'user-b11-r2-2' });
    await seedTask(store, 'task-chief-2', { ...taskPayload, title: 'Annan funktions', assigneeFunctionId: 'fn-2' }, null);
    component(actorFor('staff_member'), store);
    await screen.findByText('Annan funktions');
    const select = screen.getByText('Annan funktions').closest('div.border')!.querySelector('select') as HTMLSelectElement;
    expect(select.disabled).toBe(true);
  });
});

describe('Tasks — no takeover via reassignment (B11 fix round 3)', () => {
  afterEach(cleanup);

  it("staff cannot move another function's task (even though they could reassign it in a crafted record)", async () => {
    const store = new LocalStore({ userId: 'user-b11-r3-1' });
    await seedTask(store, 'task-b', { ...taskPayload, title: 'Bs uppgift', assigneeFunctionId: 'fn-2' }, 'fn-2');
    component(actorFor('staff_member'), store); // fn-1
    await screen.findByText('Bs uppgift');
    const select = screen.getByText('Bs uppgift').closest('div.border')!.querySelector('select') as HTMLSelectElement;
    expect(select.disabled).toBe(true);
  });
});
