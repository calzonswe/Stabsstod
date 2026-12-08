import { describe, expect, it } from 'vitest';
import { hlcInitialState } from './hlc.js';
import { EntityType, newRecord, type RecordEnvelope } from './record.js';
import { decidedRequestIds, effectiveDecisionRequestStatus } from './decisionStatus.js';

let state = hlcInitialState();
function rec(entityId: string, entityType: EntityType, payload: unknown, kind: 'put' | 'retract' = 'put', parentIds: string[] = []): RecordEnvelope {
  const { record, state: next } = newRecord({
    entityId, entityType, incidentId: 'i', parentIds, functionId: null, authorId: 'a', deviceId: 'd',
    createdAtClient: new Date().toISOString(), kind, schemaVersion: 1, payload, state,
  });
  state = next;
  return record;
}

describe('effectiveDecisionRequestStatus', () => {
  it('open + referenced by a current decision → decided', () => {
    const ids = decidedRequestIds([rec('d1', EntityType.decision, { requestId: 'r1' })]);
    expect(effectiveDecisionRequestStatus({ entityId: 'r1', status: 'open' }, ids)).toBe('decided');
    expect(effectiveDecisionRequestStatus({ entityId: 'r2', status: 'open' }, ids)).toBe('open');
  });
  it('a retracted decision does not count', () => {
    const put = rec('d2', EntityType.decision, { requestId: 'r1' });
    const retract = rec('d2', EntityType.decision, { reason: 'fel' }, 'retract', [put.id]);
    expect(decidedRequestIds([put, retract]).has('r1')).toBe(false);
  });
  it('withdrawn stays withdrawn; missing status = open', () => {
    const ids = new Set(['r1']);
    expect(effectiveDecisionRequestStatus({ entityId: 'r1', status: 'withdrawn' }, ids)).toBe('withdrawn');
    expect(effectiveDecisionRequestStatus({ entityId: 'r9' }, ids)).toBe('open');
  });
});
