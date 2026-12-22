import { describe, expect, it } from 'vitest';
import type { EntityType } from '@stabsstod/shared';
import i18n from '../i18n.ts';
import { codeLabel } from './valueLabel.js';

const CODES: [EntityType, string, string][] = [
  ['log_entry', 'category', 'event info decision contact other'],
  ['fact_item', 'status', 'verified assumption info_need refuted'],
  [
    'situation_snapshot',
    'protectedValues',
    'life_health society_functionality democracy_rights environment_economy national_sovereignty',
  ],
  ['scenario', 'horizon', 'hours two_days two_weeks custom'],
  ['scenario', 'likelihood', 'probable possible'],
  ['decision_request', 'status', 'open decided withdrawn'],
  ['decision', 'mandate', 'decision_maker delegated_chief'],
  ['task', 'status', 'proposed todo doing blocked done cancelled'],
  ['task', 'priority', 'low normal high critical'],
  ['task', 'reportForm', 'oral written none'],
  ['timeline_event', 'type', 'meeting deadline decision milestone external other'],
  ['timeline_event', 'scope', 'internal external'],
  ['briefing', 'kind', 'first_gathering first_briefing recurring other'],
  ['briefing', 'status', 'planned held cancelled'],
  [
    'shift',
    'role',
    'chief_of_staff deputy_chief function_lead staff_member decision_maker observer',
  ],
  ['actor', 'status', 'involved should_be_involved informed'],
  ['resource', 'type', 'personnel vehicle equipment facility other'],
  ['resource', 'status', 'available deployed requested unavailable'],
  ['map_feature', 'layer', 'situation operations logistics'],
  ['map_feature', 'severity', 'info warning severe'],
  ['map_feature', 'validity', 'now forecast planning'],
  ['closure_plan', 'status', 'draft active completed'],
];

describe('codeLabel', () => {
  it.each(CODES)('%s.%s: every code has a label', (type, field, codes) => {
    for (const code of codes.split(' ')) {
      const label = codeLabel(i18n.t, type, field, code);
      expect(label, code).toBeTruthy();
      expect(label).not.toBe(code);
    }
  });

  it('shows an unknown code as it is, and ignores fields that hold no code', () => {
    expect(codeLabel(i18n.t, 'task', 'status', 'mystery')).toBe('mystery');
    expect(codeLabel(i18n.t, 'task', 'title', 'todo')).toBeNull();
  });
});
