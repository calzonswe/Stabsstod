import { describe, expect, it } from 'vitest';
import { can, canPushRecord, jsonEqual, recordLikeFromEnvelope, type Actor, type RecordLike } from './permissions.js';
import { EntityType } from './record.js';

// ---------------------------------------------------------------------------
// can() — table-driven permission matrix (plan.md §7)
//
// Roles × entity types × own/foreign function × action (write / retract).
// Read is always allowed for any incident member and is not part of the
// matrix below.
// ---------------------------------------------------------------------------

const INCIDENT = 'incident-1';

function actor(role: Actor['role'], functionIds: string[] = [], userId = 'user-1'): Actor {
  return { userId, incidentId: INCIDENT, role, functionIds };
}

function record(overrides: Partial<RecordLike> = {}): RecordLike {
  return {
    entityType: EntityType.logEntry,
    incidentId: INCIDENT,
    functionId: 'fn-1',
    authorId: 'user-1',
    ...overrides,
  };
}

const OWN_FN = 'fn-1';
const FOREIGN_FN = 'fn-99';

function ownFnActor(role: Actor['role']): Actor {
  return actor(role, [OWN_FN]);
}

describe('can() permission matrix (plan.md §7)', () => {
  describe('read — every incident member can read', () => {
    it.each([
      'chief_of_staff',
      'deputy_chief',
      'function_lead',
      'staff_member',
      'decision_maker',
      'observer',
    ] as const)('allows %s to read any record of the incident', (role) => {
      expect(can(actor(role), 'read', record(), {})).toBe(true);
    });

    it('denies read to a user not in the incident', () => {
      const other = actor('staff_member', [], 'user-2');
      other.incidentId = 'incident-2';
      expect(can(other, 'read', record(), {})).toBe(false);
    });
  });

  describe('write — default rule: own function or chief/deputy', () => {
    it.each([
      ['chief_of_staff', OWN_FN, true],
      ['chief_of_staff', FOREIGN_FN, true],
      ['chief_of_staff', null, true],
      ['deputy_chief', OWN_FN, true],
      ['deputy_chief', FOREIGN_FN, true],
      ['deputy_chief', null, true],
      ['function_lead', OWN_FN, true],
      ['function_lead', FOREIGN_FN, false],
      ['function_lead', null, false],
      ['staff_member', OWN_FN, true],
      ['staff_member', FOREIGN_FN, false],
      ['staff_member', null, false],
      ['decision_maker', OWN_FN, true],
      ['decision_maker', FOREIGN_FN, false],
      ['decision_maker', null, false],
      ['observer', OWN_FN, false],
      ['observer', FOREIGN_FN, false],
      ['observer', null, false],
    ] as const)('default write: role=%s functionId=%s => %s', (role, functionId, expected) => {
      // Actor is always a member of OWN_FN; record.functionId decides own vs foreign.
      const a = actor(role, [OWN_FN]);
      expect(can(a, 'write', record({ functionId }), {})).toBe(expected);
    });
  });

  describe('write — type gates override the default', () => {
    it.each([
      // mission: decision_maker, chief_of_staff, deputy_chief
      [EntityType.mission, 'decision_maker', OWN_FN, true],
      [EntityType.mission, 'chief_of_staff', FOREIGN_FN, false], // ack-only, see below
      [EntityType.mission, 'deputy_chief', null, true],
      [EntityType.mission, 'function_lead', OWN_FN, false],
      [EntityType.mission, 'staff_member', OWN_FN, false],
      [EntityType.mission, 'observer', OWN_FN, false],
      // decision: decision_maker always; chief_of_staff only with delegated_chief
      [EntityType.decision, 'decision_maker', FOREIGN_FN, true],
      [EntityType.decision, 'chief_of_staff', OWN_FN, false],
      [EntityType.decision, 'chief_of_staff', null, false],
      [EntityType.decision, 'deputy_chief', OWN_FN, false],
      // decision_request: any writer for own function (default rule)
      [EntityType.decisionRequest, 'staff_member', OWN_FN, true],
      [EntityType.decisionRequest, 'staff_member', FOREIGN_FN, false],
      [EntityType.decisionRequest, 'chief_of_staff', null, true],
      // briefing / shift / direction / closurePlan: chief / deputy only
      [EntityType.briefing, 'chief_of_staff', OWN_FN, true],
      [EntityType.briefing, 'deputy_chief', FOREIGN_FN, true],
      [EntityType.briefing, 'staff_member', OWN_FN, false],
      [EntityType.shift, 'chief_of_staff', OWN_FN, true],
      [EntityType.shift, 'function_lead', OWN_FN, false],
      [EntityType.direction, 'deputy_chief', OWN_FN, true],
      [EntityType.closurePlan, 'chief_of_staff', OWN_FN, true],
      [EntityType.closurePlan, 'staff_member', OWN_FN, false],
      // timeline_event: chief/deputy any; function_lead own function
      [EntityType.timelineEvent, 'chief_of_staff', null, true],
      [EntityType.timelineEvent, 'deputy_chief', FOREIGN_FN, true],
      [EntityType.timelineEvent, 'function_lead', OWN_FN, true],
      [EntityType.timelineEvent, 'function_lead', FOREIGN_FN, false],
      [EntityType.timelineEvent, 'staff_member', OWN_FN, false],
      // task (§7): chief/deputy any; others need the default rule on the
      // record's functionId; assignee/status rules are tested below.
      [EntityType.task, 'chief_of_staff', FOREIGN_FN, true],
      [EntityType.task, 'deputy_chief', null, true],
      [EntityType.task, 'function_lead', OWN_FN, true],
      [EntityType.task, 'function_lead', FOREIGN_FN, false], // record in a foreign function
      [EntityType.task, 'staff_member', OWN_FN, false], // not proposed, no own assignee → denied
      // briefing_report: members of reporting function (default rule)
      [EntityType.briefingReport, 'staff_member', OWN_FN, true],
      [EntityType.briefingReport, 'staff_member', FOREIGN_FN, false],
      [EntityType.briefingReport, 'chief_of_staff', null, true],
      // handover_note: default rule
      [EntityType.handoverNote, 'staff_member', OWN_FN, true],
      [EntityType.handoverNote, 'staff_member', FOREIGN_FN, false],
    ] as const)(
      'type gate: entity=%s role=%s functionId=%s => %s',
      (
        entityType: EntityType,
        role: Actor['role'],
        functionId: string | null,
        expected: boolean,
      ) => {
        // Actor is always a member of OWN_FN; record.functionId decides own vs foreign.
        const a = actor(role, [OWN_FN]);
        expect(can(a, 'write', record({ entityType, functionId }), {})).toBe(expected);
      },
    );

    it('decision: chief_of_staff writes when mandate=delegated_chief', () => {
      const a = ownFnActor('chief_of_staff');
      expect(
        can(
          a,
          'write',
          record({
            entityType: EntityType.decision,
            mandate: 'delegated_chief',
          }),
          {},
        ),
      ).toBe(true);
    });

    it('decision: chief_of_staff does NOT write when mandate=decision_maker', () => {
      const a = ownFnActor('chief_of_staff');
      expect(
        can(
          a,
          'write',
          record({
            entityType: EntityType.decision,
            mandate: 'decision_maker',
          }),
          {},
        ),
      ).toBe(false);
    });

    it('decision: deputy_chief does NOT write even with delegated_chief', () => {
      const a = ownFnActor('deputy_chief');
      expect(
        can(
          a,
          'write',
          record({
            entityType: EntityType.decision,
            mandate: 'delegated_chief',
          }),
          {},
        ),
      ).toBe(false);
    });

    it('task: non-chief/deputy/lead may create proposed task for own function', () => {
      const a = actor('staff_member', [OWN_FN]);
      expect(
        can(
          a,
          'write',
          record({
            entityType: EntityType.task,
            functionId: OWN_FN,
            status: 'proposed',
          }),
          {},
        ),
      ).toBe(true);
    });

    it.each([
      // [role, assignee, status, expected]
      ['staff_member', OWN_FN, 'todo', true], // own function: any status
      ['staff_member', OWN_FN, 'done', true],
      ['staff_member', FOREIGN_FN, 'todo', false], // foreign assignee: only proposed
      ['staff_member', FOREIGN_FN, 'proposed', true],
      ['decision_maker', FOREIGN_FN, 'todo', false],
      ['function_lead', FOREIGN_FN, 'todo', true], // lead: any assignee
      ['chief_of_staff', FOREIGN_FN, 'todo', true],
    ] as const)(
      'task (§7): role=%s assignee=%s status=%s => %s',
      (role, assignee, status, expected) => {
        const a = actor(role, [OWN_FN]);
        expect(
          can(
            a,
            'write',
            record({
              entityType: EntityType.task,
              functionId: OWN_FN,
              status,
              assigneeFunctionId: assignee,
            }),
            {},
          ),
        ).toBe(expected);
      },
    );

    it.each([
      // Fix round 3: the assignee rule uses the entity's EXISTING (server-
      // known) version, never the incoming payload.
      // [role, existing {functionId, assignee} | null, record functionId, new assignee, status, expected]
      ['staff_member', { functionId: null, assigneeFunctionId: OWN_FN }, null, OWN_FN, 'doing', true], // chief's task assigned to me
      ['function_lead', { functionId: null, assigneeFunctionId: OWN_FN }, null, OWN_FN, 'done', true],
      ['function_lead', { functionId: FOREIGN_FN, assigneeFunctionId: OWN_FN }, FOREIGN_FN, OWN_FN, 'done', true], // A's lead → me
      ['staff_member', { functionId: FOREIGN_FN, assigneeFunctionId: OWN_FN }, FOREIGN_FN, OWN_FN, 'todo', true], // accept A's proposal
      ['staff_member', { functionId: null, assigneeFunctionId: OWN_FN }, null, FOREIGN_FN, 'todo', true], // I may reassign my task
      ['decision_maker', { functionId: null, assigneeFunctionId: OWN_FN }, null, OWN_FN, 'doing', true],
      ['staff_member', { functionId: null, assigneeFunctionId: FOREIGN_FN }, null, FOREIGN_FN, 'doing', false], // unrelated
      // Takeover: existing task of another function, payload reassigned to me.
      ['staff_member', { functionId: FOREIGN_FN, assigneeFunctionId: FOREIGN_FN }, FOREIGN_FN, OWN_FN, 'todo', false],
      ['function_lead', { functionId: null, assigneeFunctionId: FOREIGN_FN }, null, OWN_FN, 'doing', false],
      // A version may not change the record's functionId (not even chief).
      ['staff_member', { functionId: null, assigneeFunctionId: OWN_FN }, OWN_FN, OWN_FN, 'doing', false],
      ['chief_of_staff', { functionId: null, assigneeFunctionId: OWN_FN }, FOREIGN_FN, OWN_FN, 'doing', false],
      // New task: the payload's assignee does NOT open a foreign record function.
      ['staff_member', null, FOREIGN_FN, OWN_FN, 'todo', false],
      ['staff_member', null, null, OWN_FN, 'todo', false],
      ['function_lead', null, FOREIGN_FN, OWN_FN, 'todo', false],
      ['observer', { functionId: null, assigneeFunctionId: OWN_FN }, null, OWN_FN, 'doing', false],
    ] as const)(
      'task: role=%s existing=%j record=%s assignee=%s status=%s => %s',
      (role, existing, functionId, assignee, status, expected) => {
        const a = actor(role, [OWN_FN]);
        expect(
          can(
            a,
            'write',
            record({ entityType: EntityType.task, functionId, status, assigneeFunctionId: assignee }),
            { existing },
          ),
        ).toBe(expected);
      },
    );

    it.each([
      // Fix round 4: ownership comes from the server-known existing version
      // for EVERY entity type. [role, entityType, existing functionId, record functionId, expected]
      ['staff_member', EntityType.factItem, FOREIGN_FN, OWN_FN, false], // take over A's fact
      ['staff_member', EntityType.factItem, FOREIGN_FN, FOREIGN_FN, false], // not a member of A
      ['staff_member', EntityType.factItem, OWN_FN, OWN_FN, true], // own fact
      ['staff_member', EntityType.factItem, OWN_FN, FOREIGN_FN, false],
      ['staff_member', EntityType.factItem, null, OWN_FN, false], // incident-wide fact
      ['chief_of_staff', EntityType.factItem, FOREIGN_FN, OWN_FN, true], // chief moves ownership
      ['deputy_chief', EntityType.factItem, OWN_FN, null, true],
      ['function_lead', EntityType.timelineEvent, FOREIGN_FN, OWN_FN, false],
      ['function_lead', EntityType.timelineEvent, OWN_FN, OWN_FN, true],
      ['staff_member', EntityType.decisionRequest, FOREIGN_FN, OWN_FN, false],
      ['staff_member', EntityType.scenario, FOREIGN_FN, OWN_FN, false],
      ['staff_member', EntityType.actor, FOREIGN_FN, OWN_FN, false],
      ['staff_member', EntityType.resource, FOREIGN_FN, OWN_FN, false],
      ['staff_member', EntityType.mapFeature, null, OWN_FN, false],
      ['staff_member', EntityType.handoverNote, FOREIGN_FN, OWN_FN, false],
      ['staff_member', EntityType.briefingReport, FOREIGN_FN, OWN_FN, false],
      ['staff_member', EntityType.logEntry, FOREIGN_FN, OWN_FN, false],
      // Function-independent type gates are unaffected by ownership.
      ['decision_maker', EntityType.mission, FOREIGN_FN, null, true],
      ['chief_of_staff', EntityType.briefing, FOREIGN_FN, null, true],
      ['staff_member', EntityType.briefing, OWN_FN, OWN_FN, false],
    ] as const)(
      'ownership: role=%s type=%s existing=%s record=%s => %s',
      (role, entityType, existingFn, functionId, expected) => {
        expect(
          can(actor(role, [OWN_FN]), 'write', record({ entityType, functionId }), {
            existing: { functionId: existingFn },
          }),
        ).toBe(expected);
      },
    );

    it('ownership: evaluation on a closed incident follows the existing owner', () => {
      const a = actor('staff_member', [OWN_FN]);
      const ev = record({ entityType: EntityType.evaluation, functionId: OWN_FN });
      expect(can(a, 'write', ev, { incidentStatus: 'closed', existing: { functionId: OWN_FN } })).toBe(true);
      expect(can(a, 'write', ev, { incidentStatus: 'closed', existing: { functionId: FOREIGN_FN } })).toBe(false);
    });

    it('ownership: retract — author must also own the entity (or be chief/deputy)', () => {
      const env = (functionId: string | null) => ({
        entityType: EntityType.factItem,
        incidentId: INCIDENT,
        functionId,
        authorId: 'user-1',
        kind: 'retract' as const,
        payload: { reason: 'x' },
      });
      const staff = actor('staff_member', [OWN_FN]);
      expect(canPushRecord(staff, env(OWN_FN), 'user-1', { existing: { functionId: OWN_FN } })).toBe(true);
      expect(canPushRecord(staff, env(OWN_FN), 'user-1', { existing: { functionId: FOREIGN_FN } })).toBe(false);
      expect(canPushRecord(staff, env(OWN_FN), 'user-2', { existing: { functionId: OWN_FN } })).toBe(false);
      const chief = actor('chief_of_staff', []);
      expect(canPushRecord(chief, env(FOREIGN_FN), 'user-2', { existing: { functionId: FOREIGN_FN } })).toBe(true);
    });

    it('task retract (fix round 5): staff may retract their own proposal to another function', () => {
      const env = (functionId: string | null) => ({
        entityType: EntityType.task,
        incidentId: INCIDENT,
        functionId,
        authorId: 'user-1',
        kind: 'retract' as const,
        payload: { reason: 'x' },
      });
      const staff = actor('staff_member', [OWN_FN]);
      const existing = { functionId: OWN_FN, assigneeFunctionId: FOREIGN_FN };
      expect(canPushRecord(staff, env(OWN_FN), 'user-1', { existing })).toBe(true);
      // Still: author only, and only while the task is in the author's function.
      expect(canPushRecord(staff, env(OWN_FN), 'user-2', { existing })).toBe(false);
      expect(
        canPushRecord(staff, env(FOREIGN_FN), 'user-1', {
          existing: { functionId: FOREIGN_FN, assigneeFunctionId: FOREIGN_FN },
        }),
      ).toBe(false);
    });

    it('task: non-chief/deputy/lead may NOT create a non-proposed task without an own assignee', () => {
      const a = actor('staff_member', [OWN_FN]);
      expect(
        can(
          a,
          'write',
          record({
            entityType: EntityType.task,
            functionId: OWN_FN,
            status: 'todo',
          }),
          {},
        ),
      ).toBe(false);
    });

    it('task: staff_member writing foreign function is denied even when proposed', () => {
      const a = actor('staff_member', [OWN_FN]);
      expect(
        can(
          a,
          'write',
          record({
            entityType: EntityType.task,
            functionId: FOREIGN_FN,
            status: 'proposed',
          }),
          {},
        ),
      ).toBe(false);
    });
  });

  describe('retract — author or chief/deputy', () => {
    it.each([
      ['chief_of_staff', 'user-1', true],
      ['chief_of_staff', 'user-2', true],
      ['deputy_chief', 'user-99', true],
      ['function_lead', 'user-1', true],
      ['function_lead', 'user-2', false],
      ['staff_member', 'user-1', true],
      ['staff_member', 'user-2', false],
      ['decision_maker', 'user-1', true],
      ['decision_maker', 'user-2', false],
      ['observer', 'user-1', true], // observer who authored it can retract (author rule)
    ] as const)('retract: role=%s author=%s => %s', (role, authorId, expected) => {
      const a = ownFnActor(role);
      expect(can(a, 'retract', record({ authorId }), {})).toBe(expected);
    });

    it('retract: denies when authorId is missing and actor is not chief/deputy', () => {
      const a = ownFnActor('staff_member');
      expect(can(a, 'retract', record({ authorId: undefined }), {})).toBe(false);
    });

    it('retract: denies when record is in another incident', () => {
      const a = ownFnActor('chief_of_staff');
      expect(can(a, 'retract', record({ incidentId: 'incident-2' }), {})).toBe(false);
    });
  });

  describe('write — safety edges', () => {
    it('denies write when actor is not in the record incident', () => {
      const a = actor('chief_of_staff', [OWN_FN], 'user-1');
      a.incidentId = 'incident-2';
      expect(can(a, 'write', record(), {})).toBe(false);
    });

    it('denies write for null recordOrDraft', () => {
      expect(can(ownFnActor('chief_of_staff'), 'write', null, {})).toBe(false);
    });

    it('denies write when entityType is unknown (falls back to default rule)', () => {
      const a = ownFnActor('staff_member');
      expect(
        can(
          a,
          'write',
          record({ entityType: 'unknownEntity' as EntityType, functionId: OWN_FN }),
          {},
        ),
      ).toBe(true);
    });
  });

  describe('write — mission and direction (M20)', () => {
    it('mission: decision_maker and deputy_chief may write (chief: ack-only, see below)', () => {
      for (const role of ['decision_maker', 'deputy_chief'] as const) {
        expect(
          can(actor(role), 'write', record({ entityType: EntityType.mission, functionId: null }), {}),
        ).toBe(true);
      }
    });

    it('mission: function_lead (own function or not) and staff_member denied', () => {
      expect(
        can(ownFnActor('function_lead'), 'write', record({ entityType: EntityType.mission, functionId: null }), {}),
      ).toBe(false);
      expect(
        can(ownFnActor('staff_member'), 'write', record({ entityType: EntityType.mission, functionId: null }), {}),
      ).toBe(false);
      expect(
        can(ownFnActor('observer'), 'write', record({ entityType: EntityType.mission, functionId: null }), {}),
      ).toBe(false);
    });

    it('direction: chief_of_staff and deputy_chief may write', () => {
      for (const role of ['chief_of_staff', 'deputy_chief'] as const) {
        expect(
          can(actor(role), 'write', record({ entityType: EntityType.direction, functionId: null }), {}),
        ).toBe(true);
      }
    });

    it('direction: decision_maker and function_lead denied', () => {
      expect(
        can(actor('decision_maker'), 'write', record({ entityType: EntityType.direction, functionId: null }), {}),
      ).toBe(false);
      expect(
        can(ownFnActor('function_lead'), 'write', record({ entityType: EntityType.direction, functionId: null }), {}),
      ).toBe(false);
    });
  });
});

describe('canPushRecord (shared server/client push decision)', () => {
  const who = (role: Actor['role'], functionIds: string[] = ['fn-1'], userId = 'u-1'): Actor => ({
    userId,
    incidentId: 'inc',
    role,
    functionIds,
  });
  const rec = (over: Partial<Parameters<typeof canPushRecord>[1]>) => ({
    entityType: 'fact_item',
    incidentId: 'inc',
    functionId: 'fn-1',
    authorId: 'u-1',
    kind: 'put' as const,
    payload: {},
    ...over,
  });

  it('reads status and mandate from the payload', () => {
    expect(
      recordLikeFromEnvelope(rec({ payload: { status: 'todo', mandate: 'decision_maker' } })),
    ).toMatchObject({ status: 'todo', mandate: 'decision_maker' });
  });

  it('decision: chief only with a delegated_chief mandate in the record', () => {
    const d = (mandate: string) => rec({ entityType: 'decision', functionId: null, payload: { mandate } });
    expect(canPushRecord(who('chief_of_staff'), d('decision_maker'), 'x', {})).toBe(false);
    expect(canPushRecord(who('chief_of_staff'), d('delegated_chief'), 'x', {})).toBe(true);
  });

  it('task: staff member — any status for an own-function assignee, else proposed only', () => {
    const t = (status: string, assigneeFunctionId: string) =>
      rec({ entityType: 'task', payload: { status, assigneeFunctionId } });
    expect(canPushRecord(who('staff_member'), t('todo', 'fn-1'), 'x', {})).toBe(true);
    expect(canPushRecord(who('staff_member'), t('todo', 'fn-2'), 'x', {})).toBe(false);
    expect(canPushRecord(who('staff_member'), t('proposed', 'fn-2'), 'x', {})).toBe(true);
    expect(recordLikeFromEnvelope(t('todo', 'fn-2'))).toMatchObject({ assigneeFunctionId: 'fn-2' });
  });

  it('a version of another function is not writable', () => {
    expect(canPushRecord(who('staff_member'), rec({ functionId: 'fn-2' }), 'x', {})).toBe(false);
  });

  it('retract: original author or chief/deputy only; unknown entity rejected', () => {
    const r = rec({ kind: 'retract', payload: { reason: 'fel' } });
    expect(canPushRecord(who('staff_member'), r, 'someone-else', {})).toBe(false);
    expect(canPushRecord(who('staff_member'), r, 'u-1', {})).toBe(true);
    expect(canPushRecord(who('deputy_chief'), r, 'someone-else', {})).toBe(true);
    expect(canPushRecord(who('staff_member'), r, null, {})).toBe(false);
  });

  describe('decision retract (plan.md §7 retract: author or chief/deputy; final review I4)', () => {
    const dr = rec({ entityType: 'decision', functionId: null, kind: 'retract', payload: { reason: 'fel' } });
    it.each([
      ['chief_of_staff', 'someone-else', true],
      ['chief_of_staff', 'u-1', true],
      ['deputy_chief', 'someone-else', true],
      ['decision_maker', 'u-1', true],
      ['decision_maker', 'someone-else', false],
      ['function_lead', 'someone-else', false],
      ['staff_member', 'someone-else', false],
      ['observer', 'u-1', false], // observers write nothing, even as author
    ] as const)('role=%s original author=%s => %s', (role, author, expected) => {
      expect(canPushRecord(who(role), dr, author, {})).toBe(expected);
    });

    it('a decision retract is still refused in a closed incident', () => {
      expect(canPushRecord(who('chief_of_staff'), dr, 'u-1', { incidentStatus: 'closed' })).toBe(false);
    });

    it('a decision put still needs the mandate gate', () => {
      const put = rec({ entityType: 'decision', functionId: null, payload: { mandate: 'decision_maker' } });
      expect(canPushRecord(who('deputy_chief'), put, 'x', {})).toBe(false);
    });
  });

  it('closed incident: nothing but evaluation', () => {
    expect(canPushRecord(who('chief_of_staff'), rec({}), 'x', { incidentStatus: 'closed' })).toBe(false);
    expect(
      canPushRecord(who('chief_of_staff'), rec({ entityType: 'evaluation', functionId: null }), 'x', {
        incidentStatus: 'closed',
      }),
    ).toBe(true);
  });
});

describe('mission: chief of staff may only set acknowledgedByChief (plan.md §7)', () => {
  const base = { content: 'A', issuedBy: 'dm', deadline: '2026-01-01T10:00:00.000Z' };
  const ack = { userId: 'user-1', at: '2026-01-01T11:00:00.000Z' };
  const chief = actor('chief_of_staff');
  const ctx = (payload: unknown) => ({ existing: { functionId: null, payload } });
  const mission = (payload: unknown) =>
    record({ entityType: EntityType.mission, functionId: null, payload });

  it('rejects creating a mission (no existing)', () => {
    expect(can(chief, 'write', mission({ ...base, acknowledgedByChief: ack }), {})).toBe(false);
  });
  it('accepts ack-only change, key order independent', () => {
    const incoming = { deadline: base.deadline, issuedBy: 'dm', acknowledgedByChief: ack, content: 'A' };
    expect(can(chief, 'write', mission(incoming), ctx(base))).toBe(true);
  });
  it('rejects changed content, changed deadline, missing ack, foreign ack', () => {
    expect(can(chief, 'write', mission({ ...base, content: 'B', acknowledgedByChief: ack }), ctx(base))).toBe(false);
    expect(can(chief, 'write', mission({ ...base, deadline: undefined, acknowledgedByChief: ack }), ctx(base))).toBe(false);
    expect(can(chief, 'write', mission(base), ctx(base))).toBe(false);
    expect(
      can(chief, 'write', mission({ ...base, acknowledgedByChief: { ...ack, userId: 'other' } }), ctx(base)),
    ).toBe(false);
  });
  it('deputy_chief and decision_maker may write the whole mission', () => {
    for (const role of ['deputy_chief', 'decision_maker'] as const) {
      expect(can(actor(role), 'write', mission({ ...base, content: 'B' }), ctx(base))).toBe(true);
    }
  });
});

describe('jsonEqual (D5.a)', () => {
  it('compares own keys only, never inherited ones', () => {
    const inherited = Object.create({ content: 'x' }) as Record<string, unknown>;
    inherited.other = 'y';
    // Same key count; "content" exists only on the prototype of the second.
    expect(jsonEqual({ content: 'x' }, inherited)).toBe(false);
    expect(jsonEqual({ toString: 'x' }, { other: 'x' })).toBe(false);
  });

  it('compares an own __proto__ key (from JSON.parse) as ordinary data', () => {
    const a = JSON.parse('{"__proto__": {"x": 1}}') as unknown;
    const b = JSON.parse('{"other": {"x": 1}}') as unknown;
    expect(jsonEqual(a, b)).toBe(false);
    expect(jsonEqual(a, JSON.parse('{"__proto__": {"x": 1}}'))).toBe(true);
    expect(jsonEqual(a, JSON.parse('{"__proto__": {"x": 2}}'))).toBe(false);
    // Same key count; "__proto__" is own on the left, only inherited on the right
    // (`in` would say true: the right object's prototype chain has __proto__).
    expect(jsonEqual(JSON.parse('{"__proto__": {}}'), { x: {} })).toBe(false);
  });

  it('treats undefined-valued keys as absent and compares nested values', () => {
    expect(jsonEqual({ a: 1, b: undefined }, { a: 1 })).toBe(true);
    expect(jsonEqual({ a: [1, { c: 2 }] }, { a: [1, { c: 2 }] })).toBe(true);
    expect(jsonEqual({ a: [1, { c: 2 }] }, { a: [1, { c: 3 }] })).toBe(false);
  });
});
