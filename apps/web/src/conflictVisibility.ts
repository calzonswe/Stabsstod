// Keep retract-vs-edit conflicts reachable in module lists (B9 fix round 1).
//
// Most module lists hide retracted entities. When an entity's current head
// is a retraction but another device edited it concurrently (conflict), the
// list would hide it and nobody could reach the "Konflikt" badge to resolve
// it. This helper keeps such entities in the list, displayed with their
// newest 'put' version (so the card renders normally) and the badge leads to
// the conflict dialog where the retraction is one of the choices.
//
// D5: withRetractions also SHOWS plain retractions (plan.md §5.2: "shown as
// retracted (struck through, reason visible, still searchable)"), displayed
// with their last put and the reason, unless the user turned the "Show
// retracted" toggle off.

import { hlcCompare, type RecordEnvelope } from '@stabsstod/shared';
import type { MaterializedEntity } from './localStore.js';

interface ListView {
  entityId: string;
  retracted: boolean;
  current: RecordEnvelope | null;
}

export interface RetractionInfo {
  /** The retraction's reason when the item is shown as retracted, else null. */
  retractReason: string | null;
}

/** The reason of a retract record (null for a put or no record). */
export function retractReasonOf(record: RecordEnvelope | null | undefined): string | null {
  if (!record || record.kind !== 'retract') return null;
  const reason = (record.payload as { reason?: unknown } | null)?.reason;
  return typeof reason === 'string' ? reason : null;
}

function newestPutOf(entity: MaterializedEntity | undefined, from: 'heads' | 'history'): RecordEnvelope | undefined {
  return (entity?.[from] ?? [])
    .filter((r) => r.kind === 'put')
    .sort((a, b) => hlcCompare(b.hlc, a.hlc))[0];
}

/**
 * Retracted entities for a module list (D5):
 * - conflicted retraction → kept as a live item (newest put head), as in B9;
 * - plain retraction → shown with its last put as `current`, `retracted:
 *   true` and the reason — or dropped when `showRetracted` is false.
 * Callers render `retracted` items struck through and without edit controls.
 */
export function withRetractions<T extends ListView>(
  views: readonly T[],
  versionOf: (entityId: string) => MaterializedEntity | undefined,
  showRetracted: boolean,
): (T & RetractionInfo)[] {
  const out: (T & RetractionInfo)[] = [];
  for (const v of views) {
    if (!v.retracted) {
      out.push({ ...v, retractReason: null });
      continue;
    }
    const entity = versionOf(v.entityId);
    if (entity?.conflict) {
      const newestPut = newestPutOf(entity, 'heads');
      if (newestPut) out.push({ ...v, retracted: false, current: newestPut, retractReason: null });
      continue;
    }
    if (!showRetracted) continue;
    const lastPut = newestPutOf(entity, 'history');
    if (!lastPut) continue;
    out.push({ ...v, retracted: true, current: lastPut, retractReason: retractReasonOf(v.current) });
  }
  return out;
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
