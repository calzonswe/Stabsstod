import { describe, expect, it } from 'vitest';
import { EntityType } from './record.js';
import { fixedEntityId, isEntityIdAllowed } from './fixedEntityIds.js';

describe('fixed entity ids', () => {
  it('builds ids and accepts only the matching type and incident', () => {
    const id = fixedEntityId(EntityType.closurePlan, 'inc-1');
    expect(id).toBe('closure-plan-inc-1');
    expect(isEntityIdAllowed(id, 'closure_plan', 'inc-1')).toBe(true);
    expect(isEntityIdAllowed(id, 'fact_item', 'inc-1')).toBe(false);
    expect(isEntityIdAllowed(id, 'closure_plan', 'inc-2')).toBe(false);
    expect(isEntityIdAllowed('closure-plan-inc-1x', 'closure_plan', 'inc-1')).toBe(false);
    expect(isEntityIdAllowed('free-id', 'fact_item', 'inc-1')).toBe(true);
  });
  it('covers all six types', () => {
    for (const t of ['mission', 'direction', 'closure_plan', 'evaluation', 'sitrep', 'situation_snapshot'] as const) {
      expect(isEntityIdAllowed(fixedEntityId(t, 'i'), t, 'i')).toBe(true);
    }
  });
});
