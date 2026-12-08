import { EntityType } from './record.js';

// ---------------------------------------------------------------------------
// Roles and permissions — plan.md §7
//
// One pure function `can(actor, action, recordOrDraft, context)` used by both
// the server (authoritative) and the client (to hide/disable UI).
//
// Incident roles: chief_of_staff | deputy_chief | function_lead |
// staff_member | decision_maker | observer.
//
// Read: every incident member can read every record of that incident.
//
// Write rule (default): a user may create a record (or a new version) whose
// functionId is one of the user's functions in this incident.
// chief_of_staff and deputy_chief may write any functionId, including null.
//
// Type gates (override the default) per entityType — see plan.md §7.
// ---------------------------------------------------------------------------

export type IncidentRole =
  | 'chief_of_staff'
  | 'deputy_chief'
  | 'function_lead'
  | 'staff_member'
  | 'decision_maker'
  | 'observer';

export type Action = 'read' | 'write' | 'retract';

export interface Actor {
  userId: string;
  incidentId: string;
  role: IncidentRole;
  functionIds: string[]; // functions this actor is a member of in this incident
}

export interface RecordLike {
  entityType: EntityType;
  incidentId: string;
  functionId: string | null;
  authorId?: string;
  status?: string; // task status (proposed, todo, doing, …)
  assigneeFunctionId?: string; // task assignee function (payload)
  mandate?: 'decision_maker' | 'delegated_chief'; // decision mandate
  payload?: unknown; // the record's payload (mission: ack-only rule)
}

// Context passed to `can()`; carried so the caller can supply incident-level
// state such as whether the incident is closed (plan.md §7 / M36).
export interface CanContext {
  /** Incident status: 'active' | 'winding_down' | 'closed'. */
  incidentStatus?: string;
  /**
   * The entity's current version as the SERVER knows it (B11 fix rounds 3–4):
   * null/undefined = no existing put → the record creates the entity. The
   * server looks this up itself for every pushed record (latest put by
   * server_seq); the client passes its local current version so the UI
   * matches. Permission never trusts the incoming record alone for who owns
   * an entity (functionId) or a task (assignee).
   */
  existing?: ExistingVersion | null;
}

export interface ExistingVersion {
  functionId: string | null;
  /** The stored payload of the current version (mission: ack-only rule). */
  payload?: unknown;
  assigneeFunctionId?: string;
}

// Incident-wide (null) functionId may only be written by chief/deputy.
const CHIEF_OR_DEPUTY: Set<IncidentRole> = new Set(['chief_of_staff', 'deputy_chief']);

// Entity types that only chief_of_staff / deputy_chief may write.
const CHIEF_DEPUTY_WRITE: Set<EntityType> = new Set([
  EntityType.briefing,
  EntityType.shift,
  EntityType.direction,
  EntityType.closurePlan,
]);

function defaultWriteAllowed(actor: Actor, functionId: string | null): boolean {
  const isOwnFunction = functionId != null && actor.functionIds.includes(functionId);
  return isOwnFunction || CHIEF_OR_DEPUTY.has(actor.role);
}

// Entity types whose type gate ignores functionId: ownership (who may write
// a version) does not apply to them.
const FUNCTION_INDEPENDENT: Set<EntityType> = new Set([
  EntityType.mission,
  EntityType.decision,
  ...CHIEF_DEPUTY_WRITE,
]);

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Key-order independent deep equality for JSON values. */
/** Structural equality of JSON values; own keys only. Exported for tests. */
export function jsonEqual(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((x, i) => jsonEqual(x, b[i]))
    );
  }
  if (isObject(a) && isObject(b)) {
    const ka = Object.keys(a).filter((k) => a[k] !== undefined);
    const kb = Object.keys(b).filter((k) => b[k] !== undefined);
    return ka.length === kb.length && ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && jsonEqual(a[k], b[k]));
  }
  return a === b;
}

/**
 * Mission acknowledge rule: an existing mission, the incoming payload equals
 * it except for acknowledgedByChief, and the incoming acknowledgedByChief
 * names the actor.
 */
function isAcknowledgeOnly(actor: Actor, incoming: unknown, existing: unknown): boolean {
  if (!isObject(incoming) || !isObject(existing)) return false;
  const ack = incoming.acknowledgedByChief;
  if (!isObject(ack) || ack.userId !== actor.userId) return false;
  const { acknowledgedByChief: _a, ...inRest } = incoming;
  const { acknowledgedByChief: _b, ...exRest } = existing;
  void _a;
  void _b;
  return jsonEqual(inRest, exRest);
}

function canWrite(actor: Actor, r: RecordLike, context: CanContext = {}): boolean {
  // Observers may write nothing.
  if (actor.role === 'observer') {
    return false;
  }

  // Ownership (B11 fix round 4): a new version of an existing entity is
  // judged against the entity's CURRENT server-known owner, not only the
  // functionId the writer put on the incoming record. Only chief/deputy may
  // move an entity to another function; for everyone else the version must
  // keep the owner's functionId — and the rules below then check that owner.
  // (Tasks have a stricter rule of their own, see the task case.)
  if (
    context.existing &&
    !FUNCTION_INDEPENDENT.has(r.entityType) &&
    r.functionId !== context.existing.functionId &&
    !CHIEF_OR_DEPUTY.has(actor.role)
  ) {
    return false;
  }

  switch (r.entityType) {
    case EntityType.mission:
      // plan.md §7: the chief of staff may only set acknowledgedByChief.
      // decision_maker and deputy_chief may write the whole mission (literal
      // wording; to restrict the deputy too, add it to the branch below).
      if (actor.role === 'chief_of_staff') {
        return isAcknowledgeOnly(actor, r.payload, context.existing?.payload);
      }
      return ['decision_maker', 'deputy_chief'].includes(actor.role);

    case EntityType.decision:
      if (actor.role === 'decision_maker') {
        return true;
      }
      if (actor.role === 'chief_of_staff') {
        return r.mandate === 'delegated_chief';
      }
      return false;

    case EntityType.decisionRequest:
      return defaultWriteAllowed(actor, r.functionId);

    case EntityType.timelineEvent:
      if (CHIEF_OR_DEPUTY.has(actor.role)) {
        return true;
      }
      if (actor.role === 'function_lead') {
        return defaultWriteAllowed(actor, r.functionId);
      }
      return false;

    case EntityType.task:
      // plan.md §7: "task with assigneeFunctionId ≠ own function: chief/
      // deputy/function_lead; others may create only proposed tasks".
      // The record's functionId follows the default rule (the writer's own
      // function; chief/deputy any); the assignee is in the payload.
      if (context.existing) {
        // A version never changes the record's functionId (who owns it).
        if (r.functionId !== context.existing.functionId) {
          return false;
        }
        // The function the task is CURRENTLY assigned to (server-known,
        // not the incoming payload) may work on it: move it, accept a
        // proposal, edit, reassign (B11 fix rounds 2–3). Observers never
        // reach here.
        const assignee = context.existing.assigneeFunctionId;
        if (assignee !== undefined && actor.functionIds.includes(assignee)) {
          return true;
        }
      }
      if (CHIEF_OR_DEPUTY.has(actor.role)) {
        return true;
      }
      if (!defaultWriteAllowed(actor, r.functionId)) {
        return false;
      }
      if (actor.role === 'function_lead') {
        return true; // any assignee
      }
      // Others: any status for a task assigned to their own function;
      // to another function only a 'proposed' task (plan.md §7).
      return (
        (r.assigneeFunctionId !== undefined && actor.functionIds.includes(r.assigneeFunctionId)) ||
        r.status === 'proposed'
      );

    case EntityType.briefingReport:
      return defaultWriteAllowed(actor, r.functionId); // members of reporting function

    case EntityType.handoverNote:
      return defaultWriteAllowed(actor, r.functionId);

    default:
      if (CHIEF_DEPUTY_WRITE.has(r.entityType)) {
        return CHIEF_OR_DEPUTY.has(actor.role);
      }
      return defaultWriteAllowed(actor, r.functionId);
  }
}

export function can(
  actor: Actor,
  action: Action,
  recordOrDraft: RecordLike | null,
  context: CanContext,
): boolean {
  const r = recordOrDraft;
  if (!r) {
    return false;
  }
  // The actor must be a member of the record's incident.
  if (actor.incidentId !== r.incidentId) {
    return false;
  }

  if (action === 'read') {
    // Every incident member can read every record of that incident.
    return true;
  }

  if (action === 'retract') {
    // The record's author, or chief_of_staff / deputy_chief.
    return (r.authorId != null && r.authorId === actor.userId) || CHIEF_OR_DEPUTY.has(actor.role);
  }

  // action === 'write'
  // A closed incident is read-only except for evaluation records (AAR).
  if (
    context.incidentStatus === 'closed' &&
    r.entityType !== EntityType.evaluation
  ) {
    return false;
  }
  return canWrite(actor, r, context);
}

// ---------------------------------------------------------------------------
// Push decision shared by server and client (B9 fix round 1).
//
// The server checks every pushed record with exactly this logic (after the
// authorship check: authorId must be the signed-in user). The client uses it
// to offer only actions the server will accept — e.g. which version of a
// conflict the user may keep — so client and server cannot drift apart.
// ---------------------------------------------------------------------------

export interface PushableRecord {
  entityType: string;
  incidentId: string;
  functionId: string | null;
  authorId: string;
  kind: 'put' | 'retract';
  payload: unknown;
}

/** The fields of a record that can() looks at (status/mandate come from the payload). */
export function recordLikeFromEnvelope(r: Omit<PushableRecord, 'kind'>): RecordLike {
  const payload = (r.payload ?? undefined) as
    | {
        status?: string;
        mandate?: 'decision_maker' | 'delegated_chief';
        assigneeFunctionId?: unknown;
      }
    | undefined;
  return {
    entityType: r.entityType as EntityType,
    incidentId: r.incidentId,
    functionId: r.functionId,
    authorId: r.authorId,
    status: payload?.status,
    mandate: payload?.mandate,
    payload: r.payload,
    assigneeFunctionId:
      typeof payload?.assigneeFunctionId === 'string' ? payload.assigneeFunctionId : undefined,
  };
}

/**
 * Would the server accept this record from this actor?
 * - retract: only the entity's original author (author of its first put) or
 *   chief/deputy; `originalAuthorId` null (entity unknown) → rejected. A
 *   decision retract skips the put's mandate gate (it has no mandate).
 * - every record: can(actor, 'write', record) — functionId, task status and
 *   decision mandate as carried by the record itself; closed incidents are
 *   read-only except evaluation.
 */
export function canPushRecord(
  actor: Actor,
  record: PushableRecord,
  originalAuthorId: string | null,
  context: CanContext,
): boolean {
  const rl = recordLikeFromEnvelope(record);
  if (record.kind === 'retract') {
    if (originalAuthorId === null) return false;
    if (!can(actor, 'retract', { ...rl, authorId: originalAuthorId }, context)) return false;
    // A task retract carries only { reason } — no status or assignee. The
    // §7 status/assignee gate is about assigning work, not withdrawing it:
    // judge the retract like a 'proposed' task, so the author (already
    // checked above) may withdraw it while it is in their own function
    // (B11 fix round 5). Ownership is still checked against `existing`.
    if (rl.entityType === EntityType.task) {
      return can(actor, 'write', { ...rl, status: 'proposed' }, context);
    }
    // A decision retract carries only { reason } — no mandate — so the
    // mandate gate of a put cannot judge it. plan.md §7 retract rule: the
    // author (checked above) or chief/deputy may retract a decision (final
    // review I4, docs/decisions.md). Observers still write nothing, and the
    // closed-incident rule still applies.
    if (rl.entityType === EntityType.decision) {
      if (actor.role === 'observer') return false;
      return context.incidentStatus !== 'closed';
    }
  }
  return can(actor, 'write', rl, context);
}

/** The ExistingVersion of a stored put (functionId + payload assignee). */
export function existingVersionOf(r: { functionId: string | null; payload: unknown }): ExistingVersion {
  const assignee = (r.payload as { assigneeFunctionId?: unknown } | null)?.assigneeFunctionId;
  return {
    functionId: r.functionId,
    payload: r.payload,
    assigneeFunctionId: typeof assignee === 'string' ? assignee : undefined,
  };
}
