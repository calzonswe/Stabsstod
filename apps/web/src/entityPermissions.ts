// Client-side permission check for resolving a conflict (B9).
//
// Resolving writes a new version of the entity, so it is a 'write' under
// can() — checked against the entity's current version (functionId, and the
// task status / decision mandate that some type gates look at). The server
// re-checks every record, so this only hides buttons that would be rejected.

import { can, type Actor, type EntityType } from '@stabsstod/shared';
import type { MaterializedEntity } from './localStore.js';

export function canWriteEntity(
  actor: Actor | null | undefined,
  entity: MaterializedEntity,
  context: { incidentStatus?: string } = {},
): boolean {
  const rec = entity.current ?? entity.heads[0];
  if (!actor || !rec) return false;
  const payload = (rec.payload ?? {}) as { status?: unknown };
  // The decision mandate is not stored in the payload; like Decisions.tsx it
  // follows from the actor's role.
  const mandate =
    actor.role === 'decision_maker'
      ? ('decision_maker' as const)
      : actor.role === 'chief_of_staff'
        ? ('delegated_chief' as const)
        : undefined;
  return can(
    actor,
    'write',
    {
      entityType: rec.entityType as EntityType,
      incidentId: rec.incidentId,
      functionId: rec.functionId,
      authorId: rec.authorId,
      status: typeof payload.status === 'string' ? payload.status : undefined,
      mandate,
    },
    context,
  );
}
