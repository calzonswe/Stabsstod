// Client-side permission check for resolving a conflict (B9).
//
// Resolving writes a new record carrying the CHOSEN version: its functionId,
// its payload (task status, decision mandate — both stored in the payload)
// and its kind. So permission is decided per version, against the record
// that would be written, with the same shared helper the server uses on push
// (canPushRecord). A retraction may only be kept by the entity's original
// author or chief/deputy. This way the UI never offers a resolve that the
// server would reject (which would leave this device "resolved" and every
// other device still in conflict).

import { canPushRecord, type Actor, type CanContext, type RecordEnvelope } from '@stabsstod/shared';
import type { MaterializedEntity } from './localStore.js';
import { existingOf } from './writeContext.js';

/** May `actor` keep version `head` of `entity` (i.e. push the resolving record)? */
export function canResolveTo(
  actor: Actor | null | undefined,
  entity: MaterializedEntity,
  head: RecordEnvelope,
  context: CanContext = {},
): boolean {
  if (!actor) return false;
  // Original author = author of the entity's first put (the server uses the
  // first put by server order; history is ordered by HLC — the same record
  // in practice, since the first put precedes every other version).
  const firstPut = entity.history.find((r) => r.kind === 'put') ?? null;
  return canPushRecord(
    actor,
    {
      entityType: head.entityType,
      incidentId: head.incidentId,
      functionId: head.functionId,
      authorId: actor.userId,
      kind: head.kind,
      payload: head.payload,
    },
    firstPut?.authorId ?? null,
    // The server judges a resolving version against its current version of
    // the entity (task owner + assignee, B11 fix round 3).
    { ...context, existing: existingOf(entity) },
  );
}

/**
 * Props for EntityActions: `canResolveWith` gates each version's "keep"
 * button; `canWrite` is true when at least one version may be kept.
 */
export function resolvePermissions(
  actor: Actor | null | undefined,
  entity: MaterializedEntity,
  context: CanContext = {},
): { canWrite: boolean; canResolveWith: (head: RecordEnvelope) => boolean } {
  const canResolveWith = (head: RecordEnvelope) => canResolveTo(actor, entity, head, context);
  return { canWrite: entity.heads.some(canResolveWith), canResolveWith };
}
