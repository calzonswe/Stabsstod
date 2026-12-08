import { describe, expect, it } from 'vitest';
import type { RecordEnvelope } from '@stabsstod/shared';
import type { MaterializedEntity } from './localStore.js';
import { retractReasonOf, withConflictedRetractions, withRetractions } from './conflictVisibility.js';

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

describe('withRetractions (D5, plan.md §5.2)', () => {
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

  it('shows a retracted entity with its last put and the reason', () => {
    const [shown] = withRetractions([view], () => entity(false), true);
    expect(shown.retracted).toBe(true);
    expect(shown.current?.id).toBe('p');
    expect(shown.retractReason).toBe('r');
  });

  it('hides a retracted entity when the toggle is off', () => {
    expect(withRetractions([view], () => entity(false), false)).toEqual([]);
  });

  it('keeps a conflicted retraction as a live item either way', () => {
    for (const show of [true, false]) {
      const [kept] = withRetractions([view], () => entity(true), show);
      expect(kept.retracted).toBe(false);
      expect(kept.retractReason).toBeNull();
      expect(kept.current?.id).toBe('p');
    }
  });

  it('passes live items through with no reason', () => {
    const live = { entityId: 'e', retracted: false, current: put };
    expect(withRetractions([live], () => undefined, true)).toEqual([{ ...live, retractReason: null }]);
  });

  it('retractReasonOf reads the reason of a retract record only', () => {
    expect(retractReasonOf(retract)).toBe('r');
    expect(retractReasonOf(put)).toBeNull();
    expect(retractReasonOf(null)).toBeNull();
  });
});
