// Effective decision-request status — B11 fix round 1.
//
// A decision maker usually has no function, and plan.md §7 only lets a
// request's own function (or chief/deputy) write a new version of it. So
// when a decision maker decides, only the `decision` record is written and
// the request has no 'decided' version. The status every view shows is
// therefore derived: a request is 'decided' as soon as a current
// (non-retracted) decision references it via `requestId`; otherwise its own
// payload status applies. See docs/decisions.md.

import { materialize } from './materialize.js';
import { EntityType, type RecordEnvelope } from './record.js';

export type DecisionRequestStatus = 'open' | 'decided' | 'withdrawn';

/** Entity ids of requests that a current, non-retracted decision references. */
export function decidedRequestIds(records: RecordEnvelope[]): Set<string> {
  const ids = new Set<string>();
  for (const [, mat] of materialize(records)) {
    const cur = mat.current;
    if (!cur || mat.retracted || cur.entityType !== EntityType.decision) continue;
    const requestId = (cur.payload as { requestId?: unknown } | null)?.requestId;
    if (typeof requestId === 'string' && requestId) ids.add(requestId);
  }
  return ids;
}

/**
 * The status to show for a request: its own status unless it is 'open' and
 * a decision references it (then 'decided'). A withdrawn request stays
 * withdrawn.
 */
export function effectiveDecisionRequestStatus(
  request: { entityId: string; status?: string | null },
  decided: ReadonlySet<string>,
): DecisionRequestStatus {
  const own = (request.status ?? 'open') as DecisionRequestStatus;
  if (own === 'open' && decided.has(request.entityId)) return 'decided';
  return own;
}
