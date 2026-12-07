// canWriteEntity tests — B9

import { describe, expect, it } from 'vitest';
import type { Actor, RecordEnvelope } from '@stabsstod/shared';
import type { MaterializedEntity } from './localStore.js';
import { canWriteEntity } from './entityPermissions.js';

function entity(entityType: string, functionId: string | null, payload: unknown): MaterializedEntity {
  const rec = {
    id: 'r1',
    entityId: 'e1',
    entityType,
    incidentId: 'inc',
    parentIds: [],
    functionId,
    authorId: 'a',
    deviceId: 'd',
    hlc: '000000000000001-00000-d',
    createdAtClient: '2026-01-01T00:00:00.000Z',
    kind: 'put',
    schemaVersion: 1,
    payload,
  } as RecordEnvelope;
  return { entityId: 'e1', current: rec, heads: [rec], conflict: false, history: [rec], retracted: false };
}

const member = (role: Actor['role'], functionIds: string[] = ['fn-1']): Actor => ({
  userId: 'u',
  incidentId: 'inc',
  role,
  functionIds,
});

describe('canWriteEntity', () => {
  it('is false without an actor', () => {
    expect(canWriteEntity(null, entity('fact_item', 'fn-1', {}))).toBe(false);
    expect(canWriteEntity(undefined, entity('fact_item', 'fn-1', {}))).toBe(false);
  });

  it('follows the default function rule', () => {
    expect(canWriteEntity(member('staff_member'), entity('fact_item', 'fn-1', {}))).toBe(true);
    expect(canWriteEntity(member('staff_member'), entity('fact_item', 'fn-2', {}))).toBe(false);
    expect(canWriteEntity(member('observer'), entity('fact_item', 'fn-1', {}))).toBe(false);
  });

  it('passes task status and decision mandate to the type gates', () => {
    expect(canWriteEntity(member('staff_member'), entity('task', 'fn-1', { status: 'proposed' }))).toBe(true);
    expect(canWriteEntity(member('staff_member'), entity('task', 'fn-1', { status: 'todo' }))).toBe(false);
    expect(canWriteEntity(member('chief_of_staff'), entity('decision', null, {}))).toBe(true);
    expect(canWriteEntity(member('decision_maker'), entity('decision', null, {}))).toBe(true);
    expect(canWriteEntity(member('deputy_chief'), entity('decision', null, {}))).toBe(false);
  });
});
