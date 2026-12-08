// Write context — B11
//
// Every module decides two things before it writes a record:
//   1. which functionId the record gets (the server's write rule is "your own
//      function"; chief/deputy may also write the whole incident = null), and
//   2. whether the user may write at all — so write controls are disabled
//      (with a hint) instead of letting the user write something that the
//      server later rejects and silently parks in "sync problems".
// Both are decided with canPushRecord from @stabsstod/shared: the SAME check
// the server runs on push (apps/api/src/sync.ts), so the two cannot drift.

import { useEffect, useMemo, useState } from 'react';
import {
  canPushRecord,
  existingVersionOf,
  type Actor,
  type ExistingVersion,
  type RecordEnvelope,
} from '@stabsstod/shared';

const CHIEF_OR_DEPUTY: ReadonlySet<Actor['role']> = new Set(['chief_of_staff', 'deputy_chief']);

/** Entity types whose permission does not depend on the record's function. */
const FUNCTION_INDEPENDENT: ReadonlySet<string> = new Set([
  'mission',
  'decision',
  'briefing',
  'shift',
  'direction',
  'closure_plan',
]);

export interface WriteDraft {
  entityType: string;
  functionId: string | null;
  payload: unknown;
  kind: 'put';
}

/**
 * The functionId a new record gets by default: chief/deputy → null (whole
 * incident); everyone else → their function (the first one — when they have
 * several, the caller lets the user pick, see writableFunctionIds).
 */
export function defaultFunctionIdFor(
  actor: Actor | null | undefined,
  entityType: string,
): string | null {
  if (!actor) return null;
  if (CHIEF_OR_DEPUTY.has(actor.role) || FUNCTION_INDEPENDENT.has(entityType)) return null;
  return actor.functionIds[0] ?? null;
}

/** Would the server accept this new record from this actor? */
export function canCreate(
  actor: Actor | null | undefined,
  draft: WriteDraft,
  incidentStatus?: string,
): boolean {
  if (!actor) return false;
  return canPushRecord(
    actor,
    {
      entityType: draft.entityType,
      incidentId: actor.incidentId,
      functionId: draft.functionId,
      authorId: actor.userId,
      kind: 'put',
      payload: draft.payload,
    },
    null,
    { incidentStatus },
  );
}

/**
 * Every functionId this actor may write a new record of this type with, in
 * picker order: whole incident (null) first when allowed, then the actor's
 * own functions. Empty = the user may not write here at all.
 */
export function writableFunctionIds(
  actor: Actor | null | undefined,
  entityType: string,
  payload: unknown = {},
  incidentStatus?: string,
): (string | null)[] {
  if (!actor) return [];
  const candidates: (string | null)[] = [null, ...actor.functionIds];
  // A function-independent type gate (decision, briefing, …) is decided
  // once: such records are written as whole-incident (null).
  if (FUNCTION_INDEPENDENT.has(entityType)) {
    return canCreate(actor, { entityType, functionId: null, payload, kind: 'put' }, incidentStatus)
      ? [null]
      : [];
  }
  return candidates.filter((functionId) =>
    canCreate(actor, { entityType, functionId, payload, kind: 'put' }, incidentStatus),
  );
}

/** Minimal shape of a materialized entity (current version + history). */
export interface EntityLike {
  current: RecordEnvelope | null;
  history: RecordEnvelope[];
}

/**
 * The entity's current version as the server sees it (owner functionId for
 * every type, task assignee — B11 fix rounds 3–4): the server uses its latest
 * put by server_seq. Locally, puts that
 * came from the server carry serverSeq — take the highest; otherwise (only
 * local versions) the newest put by HLC. null = no put yet.
 */
export function existingOf(entity: EntityLike): ExistingVersion | null {
  const puts = entity.history.filter((r) => r.kind === 'put');
  if (puts.length === 0) return null;
  const synced = puts.filter((r) => typeof r.serverSeq === 'number');
  const pick =
    synced.length > 0
      ? synced.reduce((a, b) => ((b.serverSeq ?? 0) > (a.serverSeq ?? 0) ? b : a))
      : puts.reduce((a, b) => (b.hlc > a.hlc ? b : a));
  return existingVersionOf(pick);
}

/**
 * Fallback EntityLike for list views that carry only the current record
 * (before the full version history has loaded): the current record stands
 * in for the first put.
 */
export function entityOf(view: { current: RecordEnvelope | null }): EntityLike {
  return { current: view.current, history: view.current ? [view.current] : [] };
}

/**
 * May the actor write a new version of an existing entity? The version keeps
 * the entity's functionId (that is what the hooks write); `payload` lets
 * status-gated types (task) be checked against the new status.
 */
export function canEditEntity(
  actor: Actor | null | undefined,
  entityType: string,
  entity: EntityLike,
  payload?: unknown,
  incidentStatus?: string,
): boolean {
  const functionId = entity.current?.functionId ?? null;
  if (!actor) return false;
  return canPushRecord(
    actor,
    {
      entityType,
      incidentId: actor.incidentId,
      functionId,
      authorId: actor.userId,
      kind: 'put',
      payload: payload ?? entity.current?.payload ?? {},
    },
    null,
    { incidentStatus, existing: existingOf(entity) },
  );
}

/**
 * May the actor retract this entity? Original author (author of the first
 * put) or chief/deputy — and the retract record (entity's functionId) must
 * pass the write rule, exactly as the server checks it.
 */
export function canRetractEntity(
  actor: Actor | null | undefined,
  entityType: string,
  entity: EntityLike,
  incidentStatus?: string,
): boolean {
  if (!actor) return false;
  const firstPut = entity.history.find((r) => r.kind === 'put') ?? null;
  return canPushRecord(
    actor,
    {
      entityType,
      incidentId: actor.incidentId,
      functionId: entity.current?.functionId ?? firstPut?.functionId ?? null,
      authorId: actor.userId,
      kind: 'retract',
      payload: { reason: 'x' },
    },
    firstPut?.authorId ?? null,
    { incidentStatus, existing: existingOf(entity) },
  );
}

export type WriteBlockReason = 'closed' | 'noFunction' | 'noPermission';

/**
 * Why the actor may not create a record of this type (null = may write).
 * Drives the short hint shown next to disabled write controls.
 */
export function writeBlockReason(
  actor: Actor | null | undefined,
  entityType: string,
  incidentStatus?: string,
  payload: unknown = {},
): WriteBlockReason | null {
  if (writableFunctionIds(actor, entityType, payload, incidentStatus).length > 0) return null;
  if (incidentStatus === 'closed' && entityType !== 'evaluation') return 'closed';
  if (!actor || actor.role === 'observer') return 'noPermission';
  // Would a function make the difference? Then say so — the fix is for the
  // administrator to place the user in a function.
  if (
    actor.functionIds.length === 0 &&
    !FUNCTION_INDEPENDENT.has(entityType) &&
    writableFunctionIds({ ...actor, functionIds: ['__probe__'] }, entityType, payload, incidentStatus)
      .length > 0
  ) {
    return 'noFunction';
  }
  return 'noPermission';
}

/**
 * Create-form state for one entity type: the functionId options the user
 * may pick from, the chosen one, and whether / why writing is blocked.
 */
export function useWriteTarget(
  actor: Actor | null | undefined,
  entityType: string,
  incidentStatus?: string,
  payload: unknown = {},
): {
  options: (string | null)[];
  functionId: string | null;
  setFunctionId: (id: string | null) => void;
  canWrite: boolean;
  blockReason: WriteBlockReason | null;
} {
  const payloadKey = JSON.stringify(payload ?? {});
  const options = useMemo(
    () => writableFunctionIds(actor, entityType, JSON.parse(payloadKey), incidentStatus),
    [actor, entityType, payloadKey, incidentStatus],
  );
  const preferred = defaultFunctionIdFor(actor, entityType);
  const fallback = options.includes(preferred) ? preferred : (options[0] ?? null);
  const [picked, setPicked] = useState<string | null | undefined>(undefined);
  // Drop a pick that is no longer allowed (membership or status changed).
  useEffect(() => {
    if (picked !== undefined && !options.includes(picked)) setPicked(undefined);
  }, [options, picked]);
  const functionId = picked !== undefined && options.includes(picked) ? picked : fallback;
  return {
    options,
    functionId,
    setFunctionId: setPicked,
    canWrite: options.length > 0,
    blockReason:
      options.length > 0 ? null : writeBlockReason(actor, entityType, incidentStatus, JSON.parse(payloadKey)),
  };
}
