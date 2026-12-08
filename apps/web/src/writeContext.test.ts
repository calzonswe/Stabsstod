// writeContext tests — B11
//
// The UI decides which functionId a new record gets, and whether the user
// may write at all, with the SAME shared check the server runs on push
// (canPushRecord). These tests pin that a record the UI would write is one
// the server accepts, for every incident role.

import { describe, expect, it } from 'vitest';
import { canPushRecord, type Actor, type RecordEnvelope } from '@stabsstod/shared';
import {
  canCreate,
  canEditEntity,
  existingOf,
  canRetractEntity,
  defaultFunctionIdFor,
  writableFunctionIds,
  writeBlockReason,
} from './writeContext.js';

const actor = (role: Actor['role'], functionIds: string[] = [], userId = 'u1'): Actor => ({
  userId,
  incidentId: 'inc',
  role,
  functionIds,
});

function put(functionId: string | null, authorId = 'u1', payload: unknown = {}): RecordEnvelope {
  return {
    id: `r-${Math.random()}`,
    entityId: 'e1',
    entityType: 'log_entry',
    incidentId: 'inc',
    parentIds: [],
    functionId,
    authorId,
    deviceId: 'd',
    hlc: '000000000000001-00000-d',
    createdAtClient: '2026-01-01T00:00:00.000Z',
    kind: 'put',
    schemaVersion: 1,
    payload,
  } as RecordEnvelope;
}

/** Would the server accept a put from `a` with the functionId the UI picks? */
function serverAccepts(a: Actor, entityType: string, payload: unknown = {}): boolean {
  const fn = defaultFunctionIdFor(a, entityType);
  return canPushRecord(
    a,
    { entityType, incidentId: 'inc', functionId: fn, authorId: a.userId, kind: 'put', payload },
    null,
    {},
  );
}

describe('defaultFunctionIdFor', () => {
  it('chief/deputy → null (whole incident)', () => {
    expect(defaultFunctionIdFor(actor('chief_of_staff', ['fn-1']), 'log_entry')).toBeNull();
    expect(defaultFunctionIdFor(actor('deputy_chief'), 'log_entry')).toBeNull();
  });
  it('others → their (first) function', () => {
    expect(defaultFunctionIdFor(actor('staff_member', ['fn-2']), 'log_entry')).toBe('fn-2');
    expect(defaultFunctionIdFor(actor('function_lead', ['fn-3', 'fn-4']), 'log_entry')).toBe('fn-3');
  });
  it('no function → null', () => {
    expect(defaultFunctionIdFor(actor('staff_member'), 'log_entry')).toBeNull();
    expect(defaultFunctionIdFor(null, 'log_entry')).toBeNull();
  });
  it('the default record is accepted by the server for every writing role with a function', () => {
    for (const role of ['chief_of_staff', 'deputy_chief', 'function_lead', 'staff_member'] as const) {
      for (const type of ['log_entry', 'fact_item', 'scenario', 'actor', 'resource', 'map_feature', 'attachment', 'situation_snapshot', 'evaluation', 'decision_request']) {
        expect(serverAccepts(actor(role, ['fn-1']), type), `${role} ${type}`).toBe(true);
      }
    }
  });
});

describe('writableFunctionIds', () => {
  it('chief gets whole incident first, then own functions', () => {
    expect(writableFunctionIds(actor('chief_of_staff', ['fn-1']), 'log_entry')).toEqual([null, 'fn-1']);
  });
  it('staff in two functions get both, no null', () => {
    expect(writableFunctionIds(actor('staff_member', ['fn-1', 'fn-2']), 'log_entry')).toEqual(['fn-1', 'fn-2']);
  });
  it('staff without function and observers get nothing', () => {
    expect(writableFunctionIds(actor('staff_member'), 'log_entry')).toEqual([]);
    expect(writableFunctionIds(actor('observer', ['fn-1']), 'log_entry')).toEqual([]);
  });
  it('decision maker may write a decision (function-independent gate)', () => {
    expect(writableFunctionIds(actor('decision_maker'), 'decision', { mandate: 'decision_maker' })).toEqual([null]);
  });
  it('type gates: briefing chief/deputy only', () => {
    expect(writableFunctionIds(actor('function_lead', ['fn-1']), 'briefing')).toEqual([]);
    expect(writableFunctionIds(actor('deputy_chief'), 'briefing')).toEqual([null]);
  });
  it('closed incident: nothing except evaluation', () => {
    expect(writableFunctionIds(actor('chief_of_staff'), 'log_entry', {}, 'closed')).toEqual([]);
    expect(writableFunctionIds(actor('staff_member', ['fn-1']), 'evaluation', {}, 'closed')).toEqual(['fn-1']);
  });
});

describe('canCreate', () => {
  it('wraps canPushRecord', () => {
    const staff = actor('staff_member', ['fn-1']);
    expect(canCreate(staff, { entityType: 'log_entry', functionId: 'fn-1', payload: {}, kind: 'put' })).toBe(true);
    expect(canCreate(staff, { entityType: 'log_entry', functionId: null, payload: {}, kind: 'put' })).toBe(false);
    expect(canCreate(staff, { entityType: 'task', functionId: 'fn-1', payload: { status: 'todo' }, kind: 'put' })).toBe(false);
    expect(canCreate(staff, { entityType: 'task', functionId: 'fn-1', payload: { status: 'proposed' }, kind: 'put' })).toBe(true);
    expect(canCreate(null, { entityType: 'log_entry', functionId: 'fn-1', payload: {}, kind: 'put' })).toBe(false);
    expect(
      canCreate(staff, { entityType: 'log_entry', functionId: 'fn-1', payload: {}, kind: 'put' }, 'closed'),
    ).toBe(false);
  });
});

describe('canEditEntity / canRetractEntity', () => {
  const entity = (first: RecordEnvelope) => ({ current: first, history: [first] });
  it('edit keeps the entity functionId', () => {
    expect(canEditEntity(actor('staff_member', ['fn-1']), 'log_entry', entity(put('fn-1')))).toBe(true);
    expect(canEditEntity(actor('staff_member', ['fn-2']), 'log_entry', entity(put('fn-1')))).toBe(false);
    expect(canEditEntity(actor('chief_of_staff'), 'log_entry', entity(put('fn-1')))).toBe(true);
  });
  it('retract: original author (with write on the function) or chief/deputy', () => {
    expect(canRetractEntity(actor('staff_member', ['fn-1'], 'u1'), 'log_entry', entity(put('fn-1', 'u1')))).toBe(true);
    expect(canRetractEntity(actor('staff_member', ['fn-1'], 'u2'), 'log_entry', entity(put('fn-1', 'u1')))).toBe(false);
    expect(canRetractEntity(actor('deputy_chief', [], 'u2'), 'log_entry', entity(put('fn-1', 'u1')))).toBe(true);
    expect(canRetractEntity(actor('observer', [], 'u1'), 'log_entry', entity(put(null, 'u1')))).toBe(false);
  });
  it('decision retract: chief and deputy may, as may its author (final review I4)', () => {
    const decision = entity(put(null, 'u1'));
    expect(canRetractEntity(actor('chief_of_staff', [], 'u2'), 'decision', decision)).toBe(true);
    expect(canRetractEntity(actor('deputy_chief', [], 'u2'), 'decision', decision)).toBe(true);
    expect(canRetractEntity(actor('decision_maker', [], 'u1'), 'decision', decision)).toBe(true);
    expect(canRetractEntity(actor('staff_member', ['fn-1'], 'u2'), 'decision', decision)).toBe(false);
  });
});

describe('writeBlockReason', () => {
  it('explains why the user may not write', () => {
    expect(writeBlockReason(actor('staff_member'), 'log_entry')).toBe('noFunction');
    expect(writeBlockReason(actor('function_lead'), 'log_entry')).toBe('noFunction');
    expect(writeBlockReason(actor('observer'), 'log_entry')).toBe('noPermission');
    expect(writeBlockReason(null, 'log_entry')).toBe('noPermission');
    expect(writeBlockReason(actor('staff_member', ['fn-1']), 'briefing')).toBe('noPermission');
    expect(writeBlockReason(actor('chief_of_staff'), 'log_entry', 'closed')).toBe('closed');
    expect(writeBlockReason(actor('staff_member', ['fn-1']), 'log_entry')).toBeNull();
  });
});

describe('existingOf / task versions (B11 fix round 3)', () => {
  const task = (functionId: string | null, assignee: string, extra: Partial<RecordEnvelope> = {}): RecordEnvelope =>
    ({ ...put(functionId, 'chief', { status: 'todo', assigneeFunctionId: assignee }), entityType: 'task', ...extra }) as RecordEnvelope;

  it('picks the highest serverSeq put, else the newest by HLC', () => {
    const a = task(null, 'fn-1', { hlc: '000000000000001-00000-d', serverSeq: 5 });
    const b = task(null, 'fn-2', { hlc: '000000000000009-00000-d' }); // local, newer HLC
    expect(existingOf({ current: b, history: [a, b] })).toMatchObject({ functionId: null, assigneeFunctionId: 'fn-1' });
    expect(existingOf({ current: b, history: [b] })).toMatchObject({ functionId: null, assigneeFunctionId: 'fn-2' });
    expect(existingOf({ current: null, history: [] })).toBeNull();
  });

  it("the assignee may edit the chief's task; a takeover by payload is not allowed", () => {
    const chiefTask = task(null, 'fn-1');
    const entity = { current: chiefTask, history: [chiefTask] };
    expect(canEditEntity(actor('staff_member', ['fn-1']), 'task', entity, { status: 'doing', assigneeFunctionId: 'fn-1' })).toBe(true);
    expect(canEditEntity(actor('staff_member', ['fn-2']), 'task', entity, { status: 'doing', assigneeFunctionId: 'fn-2' })).toBe(false);
  });
});

describe('ownership from the server-known version (B11 fix round 4)', () => {
  const fact = (functionId: string | null, extra: Partial<RecordEnvelope> = {}): RecordEnvelope =>
    ({ ...put(functionId, 'u1', { text: 'x', status: 'assumption' }), entityType: 'fact_item', ...extra }) as RecordEnvelope;

  // Server knows the fact as A's (fn-A); the local current version says fn-B
  // (an unsynced or rejected local version). The UI must judge by fn-A, as
  // the server does.
  const synced = fact('fn-A', { hlc: '000000000000001-00000-d', serverSeq: 3 });
  const local = fact('fn-B', { hlc: '000000000000005-00000-d' });
  const entity = { current: local, history: [synced, local] };

  it('a member of B may not edit or retract a fact the server knows as A’s', () => {
    expect(canEditEntity(actor('staff_member', ['fn-B'], 'u1'), 'fact_item', entity)).toBe(false);
    expect(canRetractEntity(actor('staff_member', ['fn-B'], 'u1'), 'fact_item', entity)).toBe(false);
  });

  it('chief/deputy may still edit and retract it', () => {
    expect(canEditEntity(actor('chief_of_staff'), 'fact_item', entity)).toBe(true);
    expect(canRetractEntity(actor('deputy_chief', [], 'u9'), 'fact_item', entity)).toBe(true);
  });

  it('a member of A edits A’s synced fact', () => {
    const own = { current: synced, history: [synced] };
    expect(canEditEntity(actor('staff_member', ['fn-A']), 'fact_item', own)).toBe(true);
  });
});
