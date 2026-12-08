// canResolveTo / resolvePermissions tests — B9 fix round 1
//
// Permission is decided per version, against the record that would be
// written (chosen version's functionId, payload status/mandate, kind) — the
// same decision the server makes on push.

import { describe, expect, it } from 'vitest';
import type { Actor, RecordEnvelope } from '@stabsstod/shared';
import type { MaterializedEntity } from './localStore.js';
import { canResolveTo, resolvePermissions } from './entityPermissions.js';

let n = 0;
function rec(
  entityType: string,
  functionId: string | null,
  payload: unknown,
  opts: { kind?: 'put' | 'retract'; authorId?: string } = {},
): RecordEnvelope {
  n += 1;
  return {
    id: `r${n}`,
    entityId: 'e1',
    entityType,
    incidentId: 'inc',
    parentIds: [],
    functionId,
    authorId: opts.authorId ?? 'author-1',
    deviceId: 'd',
    hlc: `00000000000000${n}-00000-d`,
    createdAtClient: '2026-01-01T00:00:00.000Z',
    kind: opts.kind ?? 'put',
    schemaVersion: 1,
    payload,
  } as RecordEnvelope;
}

function conflict(...heads: RecordEnvelope[]): MaterializedEntity {
  return {
    entityId: 'e1',
    current: heads[heads.length - 1],
    heads,
    conflict: heads.length > 1,
    history: heads,
    retracted: heads[heads.length - 1].kind === 'retract',
  };
}

const member = (role: Actor['role'], functionIds: string[] = ['fn-1'], userId = 'u'): Actor => ({
  userId,
  incidentId: 'inc',
  role,
  functionIds,
});

describe('canResolveTo', () => {
  it('is false without an actor', () => {
    const h = rec('fact_item', 'fn-1', {});
    expect(canResolveTo(null, conflict(h), h)).toBe(false);
    expect(canResolveTo(undefined, conflict(h), h)).toBe(false);
  });

  it('decision: chief may not keep a version with decision_maker mandate', () => {
    const dm = rec('decision', null, { text: 'A', mandate: 'decision_maker' });
    const dc = rec('decision', null, { text: 'B', mandate: 'delegated_chief' });
    const e = conflict(dm, dc);
    expect(canResolveTo(member('chief_of_staff'), e, dm)).toBe(false);
    expect(canResolveTo(member('chief_of_staff'), e, dc)).toBe(true);
    expect(canResolveTo(member('decision_maker'), e, dm)).toBe(true);
  });

  it('task: staff member may keep a proposed version but not a todo version', () => {
    const proposed = rec('task', 'fn-1', { status: 'proposed' });
    const todo = rec('task', 'fn-1', { status: 'todo' });
    const e = conflict(proposed, todo);
    expect(canResolveTo(member('staff_member'), e, proposed)).toBe(true);
    expect(canResolveTo(member('staff_member'), e, todo)).toBe(false);
  });

  it('a version belonging to another function may not be kept', () => {
    const own = rec('fact_item', 'fn-1', { text: 'A' });
    const other = rec('fact_item', 'fn-2', { text: 'B' });
    const e = conflict(own, other);
    expect(canResolveTo(member('staff_member'), e, own)).toBe(true);
    expect(canResolveTo(member('staff_member'), e, other)).toBe(false);
  });

  it('keeping a retraction: original author or chief/deputy only', () => {
    const put = rec('fact_item', 'fn-1', { text: 'A' }, { authorId: 'author-1' });
    const retract = rec('fact_item', 'fn-1', { reason: 'fel' }, { kind: 'retract', authorId: 'author-1' });
    const e = conflict(put, retract);
    expect(canResolveTo(member('staff_member', ['fn-1'], 'not-author'), e, retract)).toBe(false);
    expect(canResolveTo(member('staff_member', ['fn-1'], 'author-1'), e, retract)).toBe(true);
    expect(canResolveTo(member('deputy_chief', [], 'not-author'), e, retract)).toBe(true);
    // The put side is still writable for the non-author member.
    expect(canResolveTo(member('staff_member', ['fn-1'], 'not-author'), e, put)).toBe(true);
  });

  it('observers may keep nothing', () => {
    const h = rec('fact_item', 'fn-1', {});
    expect(canResolveTo(member('observer'), conflict(h), h)).toBe(false);
  });
});

describe('resolvePermissions', () => {
  it('canWrite is true when at least one version may be kept', () => {
    const own = rec('fact_item', 'fn-1', {});
    const other = rec('fact_item', 'fn-2', {});
    const p = resolvePermissions(member('staff_member'), conflict(own, other));
    expect(p.canWrite).toBe(true);
    expect(p.canResolveWith(own)).toBe(true);
    expect(p.canResolveWith(other)).toBe(false);
    expect(resolvePermissions(member('staff_member', ['fn-9']), conflict(own, other)).canWrite).toBe(false);
  });
});
