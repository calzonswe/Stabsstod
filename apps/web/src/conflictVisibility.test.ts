import { describe, expect, it } from 'vitest';
import type { RecordEnvelope } from '@stabsstod/shared';
import type { MaterializedEntity } from './localStore.js';
import { withConflictedRetractions } from './conflictVisibility.js';

function rec(id: string, kind: 'put' | 'retract', wall: number): RecordEnvelope {
  return {
    id,
    entityId: 'e',
    entityType: 'task',
    incidentId: 'i',
    parentIds: [],
    functionId: null,
    authorId: 'a',
    deviceId: 'd',
    hlc: `${String(wall).padStart(15, '0')}-00000-d`,
    createdAtClient: '',
    kind,
    schemaVersion: 1,
    payload: kind === 'put' ? { title: id } : { reason: 'r' },
  } as RecordEnvelope;
}

describe('withConflictedRetractions', () => {
  const put = rec('p', 'put', 1);
  const retract = rec('x', 'retract', 2);
  const entity = (conflict: boolean): MaterializedEntity => ({
    entityId: 'e',
    current: retract,
    heads: conflict ? [put, retract] : [retract],
    conflict,
    history: [put, retract],
    retracted: true,
  });
  const view = { entityId: 'e', retracted: true, current: retract };

  it('drops a plain retraction', () => {
    expect(withConflictedRetractions([view], () => entity(false))).toEqual([]);
  });

  it('keeps a conflicted retraction, displayed with the newest put head', () => {
    const [kept] = withConflictedRetractions([view], () => entity(true));
    expect(kept.retracted).toBe(false);
    expect(kept.current?.id).toBe('p');
  });

  it('passes non-retracted views through unchanged', () => {
    const live = { entityId: 'e', retracted: false, current: put };
    expect(withConflictedRetractions([live], () => undefined)).toEqual([live]);
  });
});
