// Keep retract-vs-edit conflicts reachable in module lists (B9 fix round 1).
//
// Most module lists hide retracted entities. When an entity's current head
// is a retraction but another device edited it concurrently (conflict), the
// list would hide it and nobody could reach the "Konflikt" badge to resolve
// it. This helper keeps such entities in the list, displayed with their
// newest 'put' version (so the card renders normally) and the badge leads to
// the conflict dialog where the retraction is one of the choices.
//
// (Showing ALL retracted entities struck through, plan.md §5.2, is a
// separate follow-up — this only covers the conflict case.)

import { hlcCompare, type RecordEnvelope } from '@stabsstod/shared';
import type { MaterializedEntity } from './localStore.js';

interface ListView {
  entityId: string;
  retracted: boolean;
  current: RecordEnvelope | null;
}

/**
 * Views whose current head is a retraction are dropped — unless the entity
 * is in conflict, in which case it is kept (retracted: false, current: the
 * newest put head) so it renders like any other item.
 */
export function withConflictedRetractions<T extends ListView>(
  views: readonly T[],
  versionOf: (entityId: string) => MaterializedEntity | undefined,
): T[] {
  const out: T[] = [];
  for (const v of views) {
    if (!v.retracted) {
      out.push(v);
      continue;
    }
    const entity = versionOf(v.entityId);
    if (!entity?.conflict) continue;
    const newestPut = entity.heads
      .filter((h) => h.kind === 'put')
      .sort((a, b) => hlcCompare(b.hlc, a.hlc))[0];
    if (!newestPut) continue;
    out.push({ ...v, retracted: false, current: newestPut });
  }
  return out;
}
