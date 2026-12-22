// Labels for coded payload values in the conflict/history views: records store
// codes ('life_health', 'todo'), users should read the same words as in the
// forms. Only the listed fields are translated, so free text that happens to
// equal a code is left alone; a code without a label is shown as it is.
import type { TFunction } from 'i18next';
import { EntityType, normalizeProtectedValues } from '@stabsstod/shared';

const CODE_FIELDS: Partial<Record<EntityType, Record<string, (code: string) => string>>> = {
  [EntityType.logEntry]: { category: (c) => `logbook.category.${c}` },
  [EntityType.factItem]: { status: (c) => `facts.status.${c}` },
  [EntityType.situationSnapshot]: { protectedValues: (c) => `situation.protected.${c}` },
  [EntityType.scenario]: {
    horizon: (c) => `scenarios.horizon.${c}`,
    likelihood: (c) => `scenarios.likelihood.${c}`,
  },
  [EntityType.decisionRequest]: { status: (c) => `decisions.status.${c}` },
  [EntityType.decision]: { mandate: (c) => `decisions.decision.mandate.${c}` },
  [EntityType.task]: {
    status: (c) => `tasks.kanban.${c}`,
    priority: (c) => `tasks.form.priority.${c}`,
    reportForm: (c) => `tasks.form.reportForm.${c}`,
  },
  [EntityType.timelineEvent]: {
    type: (c) => `timeline.type.${c}`,
    scope: (c) => `timeline.scope.${c}`,
  },
  [EntityType.briefing]: {
    kind: (c) => `briefings.kind.${c}`,
    status: (c) => `briefings.status.${c}`,
  },
  [EntityType.shift]: { role: (c) => `shifts.role.${c}` },
  [EntityType.actor]: { status: (c) => `actors.status.${c}` },
  [EntityType.resource]: {
    type: (c) => `resources.type.${c}`,
    status: (c) => `resources.status.${c}`,
  },
  [EntityType.mapFeature]: {
    layer: (c) => `map.layer.${c}`,
    severity: (c) => `map.severity.${c}`,
    validity: (c) => `map.validity.${c}`,
  },
  [EntityType.closurePlan]: { status: (c) => closureStatusKey(c) },
};

export function closureStatusKey(status: string): string {
  return `closurePlan.status${status.charAt(0).toUpperCase()}${status.slice(1)}`;
}

/** The label for a coded value, or null when the field is not a coded one. */
export function codeLabel(
  t: TFunction,
  entityType: string,
  field: string,
  value: string,
): string | null {
  const key = CODE_FIELDS[entityType as EntityType]?.[field];
  if (!key || value === '') return null;
  let codes = value.split(', '); // flattenPayload joins arrays this way
  if (field === 'protectedValues') {
    // Older records hold the previous codes.
    codes = [...new Set(codes.flatMap((c) => normalizeProtectedValues([c])[0] ?? c))];
  }
  return codes.map((c) => t(key(c), { defaultValue: c })).join(', ');
}
