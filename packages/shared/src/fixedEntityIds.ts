// Fixed (predictable) entity ids of the one-per-incident entities. Client and
// server share this table so the server can reserve each prefix for its type:
// otherwise any member could push e.g. a fact_item with the entityId
// `closure-plan-<incidentId>` first and block that feature for the incident.

import { EntityType } from './record.js';

export const RESERVED_ID_PREFIXES: Readonly<Record<string, EntityType>> = {
  'mission-': EntityType.mission,
  'direction-': EntityType.direction,
  'closure-plan-': EntityType.closurePlan,
  'evaluation-': EntityType.evaluation,
  'sitrep-': EntityType.sitrep,
  'snapshot-': EntityType.situationSnapshot,
};

/** The fixed entity id of a one-per-incident entity type. */
export function fixedEntityId(type: EntityType, incidentId: string): string {
  for (const [prefix, t] of Object.entries(RESERVED_ID_PREFIXES)) {
    if (t === type) return `${prefix}${incidentId}`;
  }
  throw new Error(`entity type ${type} has no fixed entity id`);
}

/**
 * Whether a record may use this entityId. Ids outside the reserved prefixes
 * are always fine; a reserved id is allowed only for the matching type and
 * only for the incident whose id it carries.
 */
export function isEntityIdAllowed(
  entityId: string,
  entityType: string,
  incidentId: string,
): boolean {
  for (const [prefix, type] of Object.entries(RESERVED_ID_PREFIXES)) {
    if (entityId.startsWith(prefix)) {
      return entityType === type && entityId === `${prefix}${incidentId}`;
    }
  }
  return true;
}
