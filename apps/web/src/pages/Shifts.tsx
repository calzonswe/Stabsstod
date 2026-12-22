// Shifts — plan.md §5 / M25
//
// "Stab" tab, part 2: shifts and handovers (vakthållning).
//
// - "I tjänst nu" (on duty now): the shifts covering the current moment,
//   live (30 s tick), both boundaries inclusive so at the handover moment
//   both the outgoing and the incoming person are on duty.
// - Warnings (advisory, non-blocking — plan.md §10 M25): shift over 8 h,
//   overlap under 30 min, chief of staff and decision maker changing at the
//   same time, all members of a function changing at once.
// - Roster grid per function (one column per function, shifts by start).
//   Scheduling is chief/deputy only; a correction is a retract with a reason
//   (append-only).
// - Handover notes per function: everyone who can write for the function
//   summarises the most important to hand over; a note may link a shift and
//   name the person taking over.

import { formatDateTime, formatTime, fromDateTimeLocal, useDisplayTimeZone } from '../time.js';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { FormEvent as ReactFormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  collectShiftWarnings,
  onDutyNow,
  type Actor,
  type HandoverNotePayload,
  type ShiftPayload,
  type ShiftWarning,
} from '@stabsstod/shared';
import type { LocalStore } from '../localStore.js';
import { useMemberNames } from '../hooks/useMemberNames.js';
import { useEntityVersions } from '../hooks/useEntityVersions.js';
import {
  useShifts,
  type HandoverNoteDraft,
  type ShiftDraft,
  type ShiftView,
  type HandoverNoteView,
} from '../hooks/useShifts.js';
import { Dialog } from '../components/Dialog.js';
import { EntityActions } from '../components/EntityActions.js';
import { ErrorNotice } from '../components/ErrorNotice.js';
import { resolvePermissions } from '../entityPermissions.js';
import { canCreate, canRetractEntity, entityOf, writeBlockReason } from '../writeContext.js';
import { WriteHint } from '../components/WriteControls.js';
import { withRetractions } from '../conflictVisibility.js';
import { RetractedNote, RETRACTED_TEXT, ShowRetractedToggle, useShowRetracted } from '../components/Retracted.js';

const VERSIONED_TYPES = ['shift', 'handover_note'] as const;

export interface MemberRef {
  id: string;
  username: string;
  displayName: string | null;
  role: string;
  functionIds: string[];
}

export interface ShiftsProps {
  store: LocalStore | null;
  incidentId: string;
  authorId: string;
  actor: Actor | null;
  functions: { id: string; name: string }[];
  members: MemberRef[];
  /** Incident status: a closed incident is read-only (plan.md §7 / M36). */
  incidentStatus?: string;
}

// The six incident roles a person holds while on the shift.
const ROLES: ShiftPayload['role'][] = [
  'chief_of_staff',
  'deputy_chief',
  'function_lead',
  'staff_member',
  'decision_maker',
  'observer',
];

function formatWhen(iso: string): string {
  return formatDateTime(iso);
}

function formatClock(iso: string): string {
  return formatTime(iso);
}

function formatDuration(ms: number): string {
  const totalMin = Math.max(0, Math.round(ms / 60_000));
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h > 0 && m > 0) return `${h} h ${m} min`;
  if (h > 0) return `${h} h`;
  return `${m} min`;
}

// datetime-local value → ISO (UTC), interpreted in the display time zone.
function localToIso(value: string, tz: string): string {
  return fromDateTimeLocal(value, tz);
}

export default function Shifts({
  store,
  incidentId,
  authorId,
  actor,
  functions,
  members,
  incidentStatus,
}: ShiftsProps) {
  const { t } = useTranslation();
  const metaNames = useMemberNames();
  useDisplayTimeZone(); // re-render when the display zone changes
  const {
    shifts,
    notes,
    loading,
    error,
    createShift,
    retractShift,
    addNote,
    retractNote,
    refresh,
  } = useShifts(store, incidentId, authorId);
  // B9: heads/history for conflict badge + version history.
  const versions = useEntityVersions(store, incidentId, VERSIONED_TYPES);
  const shiftLabels = useMemo(
    () => ({
      functionId: t('shifts.form.function'),
      userId: t('shifts.form.user'),
      role: t('shifts.form.role'),
      start: t('shifts.form.start'),
      end: t('shifts.form.end'),
    }),
    [t],
  );
  const noteLabels = useMemo(
    () => ({
      shiftId: t('shifts.field.shift'),
      fromUserId: t('shifts.field.from'),
      toUserId: t('shifts.field.to'),
      text: t('shifts.noteForm.text'),
    }),
    [t],
  );
  const actionsFor = (entityId: string, kind: 'shift' | 'note') => {
    const v = versions.get(entityId);
    if (!v) return null;
    return (
      <EntityActions
        entity={v}
        fieldLabels={kind === 'shift' ? shiftLabels : noteLabels}
        {...resolvePermissions(actor, v, { incidentStatus })}
        store={store}
        actorUserId={authorId}
      />
    );
  };

  // Same checks as the server's push (B11), incl. closed incident.
  const canSchedule = canCreate(
    actor,
    { entityType: 'shift', functionId: null, payload: {}, kind: 'put' },
    incidentStatus,
  );
  // Why this user can write no handover note at all (no function, …).
  const noteBlock = writeBlockReason(actor, 'handover_note', incidentStatus);

  const isOwn = (functionId: string) => actor?.functionIds.includes(functionId) ?? false;
  const canWriteNote = (functionId: string) =>
    canCreate(
      actor,
      { entityType: 'handover_note', functionId, payload: {}, kind: 'put' },
      incidentStatus,
    );
  const [noteForOther, setNoteForOther] = useState('');
  const otherNoteFunctions = functions.filter((f) => !isOwn(f.id) && canWriteNote(f.id));

  // Live "now" (refreshed every 30 s).
  const [now, setNow] = useState(() => new Date().toISOString());
  useEffect(() => {
    const timer = setInterval(
      () => setNow(new Date().toISOString()),
      30_000,
    );
    return () => clearInterval(timer);
  }, []);

  // D5 (§5.2): retracted shifts/notes are listed struck through with the
  // reason unless toggled off; a retraction in conflict stays visible (B9).
  // Warnings, "on duty now" and the note form use live shifts only.
  const [showRetracted, setShowRetracted] = useShowRetracted();
  const rosterShifts = useMemo(
    () =>
      withRetractions(shifts, (id) => versions.get(id), showRetracted)
        .filter((s) => s.current)
        .map((s) => ({
          view: s,
          payload: s.current!.payload as ShiftPayload,
          retractedReason: s.retracted ? s.retractReason : undefined,
        })),
    [shifts, versions, showRetracted],
  );
  const liveShifts = useMemo(
    () => rosterShifts.filter((s) => s.retractedReason === undefined),
    [rosterShifts],
  );

  const shiftInfos = useMemo(
    () =>
      liveShifts.map((s) => ({
        functionId: s.payload.functionId,
        userId: s.payload.userId,
        start: s.payload.start,
        end: s.payload.end,
        role: s.payload.role,
      })),
    [liveShifts],
  );

  const warnings = useMemo(
    () => collectShiftWarnings(shiftInfos),
    [shiftInfos],
  );
  const onDuty = useMemo(
    () => onDutyNow(shiftInfos, now),
    [shiftInfos, now],
  );

  const nameOf = (userId: string): string => {
    const m = members.find((m) => m.id === userId);
    return m ? (m.displayName ?? m.username) : metaNames.userName(userId);
  };
  const functionNameOf = (functionId: string | null): string => {
    const fn = functions.find((f) => f.id === functionId);
    return fn ? fn.name : metaNames.functionName(functionId);
  };
  const roleLabel = (role: string): string => t(`shifts.role.${role}`);

  if (loading) {
    return <div className="text-slate-500">{t('shifts.loading')}</div>;
  }

  const shiftById = (id: string) =>
    liveShifts.find((s) => s.view.entityId === id)?.payload;

  return (
    <div className="space-y-6">
      {error && <ErrorNotice message={error} onRetry={() => void refresh()} />}
      <WriteHint reason={noteBlock} />

      {/* On duty now */}
      <section
        data-testid="on-duty-now"
        className="bg-white border border-emerald-200 rounded-lg shadow-sm p-4"
      >
        <h2 className="text-lg font-semibold text-slate-900 mb-2">
          {t('shifts.onDutyNow')}
        </h2>
        {onDuty.length === 0 ? (
          <div className="text-sm text-slate-500">
            {t('shifts.onDutyNowEmpty')}
          </div>
        ) : (
          <ul className="text-sm text-slate-800 space-y-1">
            {onDuty.map((info) => (
              <li
                key={`${info.functionId}:${info.userId}:${info.start}`}
              >
                <span className="font-medium">{nameOf(info.userId)}</span>
                {' — '}
                {functionNameOf(info.functionId)}
                {' '}
                <span className="text-slate-600">
                  ({roleLabel(info.role)},{formatClock(info.start)}–
                  {formatClock(info.end)})
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Warnings (advisory, non-blocking) */}
      {warnings.length > 0 && (
        <section
          data-testid="shift-warnings"
          className="bg-amber-50 border border-amber-300 rounded-lg p-4"
        >
          <h2 className="text-lg font-semibold text-amber-900 mb-2">
            {t('shifts.warnings')}
          </h2>
          <ul className="text-sm text-amber-900 space-y-1">
            {warnings.map((w, i) => (
              <li key={i}>
                <span className="font-medium">
                  {t(warningLabelKey(w))}
                </span>
                {' '}
                {warningDetails(w, nameOf, functionNameOf, t('shifts.warning.gap'))}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Schedule form (chief / deputy only) */}
      {canSchedule && (
        <ScheduleShiftForm
          functions={functions}
          members={members}
          onSubmit={async (draft) => {
            await createShift(draft);
          }}
        />
      )}

      {/* Roster grid per function */}
      <section className="bg-white border border-slate-200 rounded-lg shadow-sm p-4">
        <div className="flex items-center justify-between gap-3 mb-2">
          <h2 className="text-lg font-semibold text-slate-900">{t('shifts.roster')}</h2>
          <ShowRetractedToggle value={showRetracted} onChange={setShowRetracted} />
        </div>
        {rosterShifts.length === 0 ? (
          <div className="text-sm text-slate-500">{t('shifts.empty')}</div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {functions.map((fn) => {
              const fnShifts = rosterShifts
                .filter((s) => s.payload.functionId === fn.id)
                .sort(
                  (a, b) =>
                    Date.parse(a.payload.start) - Date.parse(b.payload.start),
                );
              return (
                <div
                  key={fn.id}
                  data-testid={`roster-${fn.id}`}
                  className="border border-slate-200 rounded p-2"
                >
                  <h3 className="text-sm font-semibold text-slate-800 mb-1">
                    {fn.name}
                  </h3>
                  {fnShifts.length === 0 ? (
                    <div className="text-xs text-slate-500">—</div>
                  ) : (
                    <ul className="space-y-2">
                      {fnShifts.map(({ view, payload, retractedReason }) => (
                        <ShiftRow
                          key={view.entityId}
                          view={view}
                          payload={payload}
                          retractedReason={retractedReason}
                          userName={nameOf(payload.userId)}
                          roleLabel={roleLabel(payload.role)}
                          canManage={canSchedule && retractedReason === undefined}
                          onRetract={retractShift}
                          actions={actionsFor(view.entityId, 'shift')}
                        />
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Handover notes: my own functions; the staff leadership may pick another. */}
      {otherNoteFunctions.length > 0 && (
        <label className="flex flex-wrap items-center gap-2 text-sm text-slate-700">
          {t('shifts.noteForOther')}
          <select
            value={noteForOther}
            onChange={(e) => setNoteForOther(e.target.value)}
            className="border border-slate-300 rounded px-2 py-1 text-sm bg-white"
          >
            <option value="">{t('shifts.noteForOther.pick')}</option>
            {otherNoteFunctions.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {functions.map((fn) => {
        const mayWriteNote = canWriteNote(fn.id);
        const fnNotes = withRetractions(notes, (id) => versions.get(id), showRetracted)
          .filter((n) => n.current && n.functionId === fn.id)
          .sort(
            (a, b) =>
              (b.current?.createdAtClient ?? '').localeCompare(
                a.current?.createdAtClient ?? '',
              ),
          );
        const showForm = mayWriteNote && (isOwn(fn.id) || noteForOther === fn.id);
        if (fnNotes.length === 0 && !showForm) return null;
        return (
          <section
            key={fn.id}
            data-testid={`notes-${fn.id}`}
            className="bg-white border border-slate-200 rounded-lg shadow-sm p-4 space-y-3"
          >
            <h2 className="text-lg font-semibold text-slate-900">
              {fn.name} — {t('shifts.notes')}
            </h2>
            {fnNotes.length === 0 ? (
              <div className="text-sm text-slate-500">
                {t('shifts.notesEmpty')}
              </div>
            ) : (
              <ul className="space-y-2">
                {fnNotes.map((n) => (
                  <NoteRow
                    key={n.entityId}
                    view={n}
                    payload={n.current!.payload as HandoverNotePayload}
                    shiftLabel={(id: string) =>
                      shiftById(id)
                        ? `${nameOf(shiftById(id)!.userId)} ${formatClock(
                            shiftById(id)!.start,
                          )}`
                        : id
                    }
                    nameOf={nameOf}
                    retractedReason={n.retracted ? n.retractReason : undefined}
                    canRetract={!n.retracted && canRetractEntity(
                      actor,
                      'handover_note',
                      versions.get(n.entityId) ?? entityOf(n),
                      incidentStatus,
                    )}
                    onRetract={retractNote}
                    actions={actionsFor(n.entityId, 'note')}
                  />
                ))}
              </ul>
            )}
            {showForm && actor && (
              <NoteForm
                functionId={fn.id}
                authorId={actor.userId}
                shifts={liveShifts
                  .filter((s) => s.payload.functionId === fn.id)
                  .map((s) => ({
                    entityId: s.view.entityId,
                    label: `${nameOf(s.payload.userId)} ${formatClock(
                      s.payload.start,
                    )}–${formatClock(s.payload.end)}`,
                  }))}
                members={members}
                onSave={(draft) => addNote(draft, fn.id)}
              />
            )}
          </section>
        );
      })}
    </div>
  );
}

function warningLabelKey(w: ShiftWarning): string {
  switch (w.kind) {
    case 'shift_over_8h':
      return 'shifts.warning.over8h';
    case 'overlap_under_30min':
      return 'shifts.warning.overlap';
    case 'chief_and_decision_maker_changing_at_once':
      return 'shifts.warning.chiefDecision';
    case 'whole_function_changing_at_once':
      return 'shifts.warning.wholeFunction';
  }
}

function warningDetails(
  w: ShiftWarning,
  nameOf: (id: string) => string,
  functionNameOf: (id: string | null) => string,
  gapWord: string,
): string {
  switch (w.kind) {
    case 'shift_over_8h':
      return `${nameOf(w.userId)} ${formatWhen(w.start)}–${formatWhen(w.end)}`;
    case 'overlap_under_30min':
      return `${nameOf(w.firstUserId)} → ${nameOf(w.secondUserId)} ${formatWhen(w.time)} (${
        w.overlapMs < 0 ? gapWord : `${Math.round(w.overlapMs / 60_000)} min`
      })`;
    case 'chief_and_decision_maker_changing_at_once':
      return formatWhen(w.time);
    case 'whole_function_changing_at_once':
      return `${functionNameOf(w.functionId)} ${formatWhen(w.time)}`;
  }
}

// ---------------------------------------------------------------------------
// Schedule form (chief / deputy only)
// ---------------------------------------------------------------------------

interface ScheduleShiftFormProps {
  functions: { id: string; name: string }[];
  members: MemberRef[];
  onSubmit: (draft: ShiftDraft) => Promise<void>;
}

function ScheduleShiftForm({
  functions,
  members,
  onSubmit,
}: ScheduleShiftFormProps) {
  const { t } = useTranslation();
  const tz = useDisplayTimeZone();
  const [functionId, setFunctionId] = useState('');
  const [userId, setUserId] = useState('');
  const [role, setRole] = useState<ShiftPayload['role']>('staff_member');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const submit = async (e: ReactFormEvent) => {
    e.preventDefault();
    if (!functionId || !userId || !start || !end) {
      setErr(t('shifts.form.required'));
      return;
    }
    if (Date.parse(localToIso(end, tz)) <= Date.parse(localToIso(start, tz))) {
      setErr(t('shifts.form.endAfterStart'));
      return;
    }
    setErr('');
    setBusy(true);
    try {
      await onSubmit({
        functionId,
        userId,
        start: localToIso(start, tz),
        end: localToIso(end, tz),
        role,
      });
      setFunctionId('');
      setUserId('');
      setRole('staff_member');
      setStart('');
      setEnd('');
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'save failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={submit}
      className="bg-white border border-slate-200 rounded-lg shadow-sm p-4 space-y-3"
    >
      <h2 className="text-lg font-semibold text-slate-900">
        {t('shifts.schedule')}
      </h2>
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
        <label className="block text-sm">
          <span className="font-medium text-slate-700">
            {t('shifts.form.function')}
          </span>
          <select
            data-testid="schedule-function"
            value={functionId}
            onChange={(e) => setFunctionId(e.target.value)}
            className="mt-1 w-full border border-slate-300 rounded px-2 py-1 bg-white"
          >
            <option value="">—</option>
            {functions.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm">
          <span className="font-medium text-slate-700">
            {t('shifts.form.user')}
          </span>
          <select
            data-testid="schedule-user"
            value={userId}
            onChange={(e) => setUserId(e.target.value)}
            className="mt-1 w-full border border-slate-300 rounded px-2 py-1 bg-white"
          >
            <option value="">—</option>
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.displayName ?? m.username}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm">
          <span className="font-medium text-slate-700">
            {t('shifts.form.role')}
          </span>
          <select
            data-testid="schedule-role"
            value={role}
            onChange={(e) =>
              setRole(e.target.value as ShiftPayload['role'])
            }
            className="mt-1 w-full border border-slate-300 rounded px-2 py-1 bg-white"
          >
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {t(`shifts.role.${r}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm">
          <span className="font-medium text-slate-700">
            {t('shifts.form.start')}
          </span>
          <input
            data-testid="schedule-start"
            type="datetime-local"
            value={start}
            onChange={(e) => setStart(e.target.value)}
            className="mt-1 w-full border border-slate-300 rounded px-2 py-1"
          />
        </label>
        <label className="block text-sm">
          <span className="font-medium text-slate-700">
            {t('shifts.form.end')}
          </span>
          <input
            data-testid="schedule-end"
            type="datetime-local"
            value={end}
            onChange={(e) => setEnd(e.target.value)}
            className="mt-1 w-full border border-slate-300 rounded px-2 py-1"
          />
        </label>
      </div>
      {err && <div className="text-sm text-red-700">{err}</div>}
      <div>
        <button
          type="submit"
          disabled={busy}
          className="bg-blue-700 text-white text-sm px-4 py-2 rounded disabled:opacity-50"
        >
          {busy ? t('shifts.form.saving') : t('shifts.form.save')}
        </button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// One shift in the roster (with retract-with-reason for chief/deputy)
// ---------------------------------------------------------------------------

interface ShiftRowProps {
  view: ShiftView;
  payload: ShiftPayload;
  /** Set (string or null) when the shift is shown as retracted (D5). */
  retractedReason?: string | null;
  userName: string;
  roleLabel: string;
  canManage: boolean;
  onRetract: (entityId: string, reason: string) => Promise<void>;
  actions: ReactNode;
}

function ShiftRow({
  view,
  payload,
  retractedReason,
  userName,
  roleLabel,
  canManage,
  onRetract,
  actions,
}: ShiftRowProps) {
  const { t } = useTranslation();
  const [retractOpen, setRetractOpen] = useState(false);
  const [retractReason, setRetractReason] = useState('');

  const doRetract = async () => {
    if (!retractReason.trim()) return;
    await onRetract(view.entityId, retractReason.trim());
  };

  return (
    <li
      data-testid={`shift-row-${view.entityId}`}
      className={`text-sm border-b border-slate-100 pb-1 ${
        retractedReason !== undefined ? 'opacity-70' : ''
      }`}
    >
      {retractedReason !== undefined && <RetractedNote reason={retractedReason} />}
      <div className="font-medium text-slate-800 flex items-center justify-between gap-2">
        <span className={retractedReason !== undefined ? RETRACTED_TEXT : ''}>
          {userName}{' '}
          <span className="text-slate-500 font-normal">({roleLabel})</span>
        </span>
        {actions}
      </div>
      <div className={`text-slate-700 ${retractedReason !== undefined ? RETRACTED_TEXT : ''}`}>
        {formatWhen(payload.start)} – {formatWhen(payload.end)}{' '}
        <span className="text-slate-500">
          ({formatDuration(Date.parse(payload.end) - Date.parse(payload.start))})
        </span>
      </div>
      {canManage && (
        <div className="mt-1 space-y-1">
          <button
            type="button"
            onClick={() => setRetractOpen((v) => !v)}
            className="text-xs text-red-700 border border-red-300 rounded px-2 py-0.5"
          >
            {t('shifts.remove')}
          </button>
          {retractOpen && (
            <Dialog title={t('shifts.retract.title')} onClose={() => setRetractOpen(false)}>
              <div className="space-y-2">
                <input
                  type="text"
                  value={retractReason}
                  onChange={(e) => setRetractReason(e.target.value)}
                  placeholder={t('shifts.retract.reason')}
                  aria-label={t('shifts.retract.reason')}
                  className="w-full border border-red-300 rounded px-2 py-1 text-xs"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={!retractReason.trim()}
                    onClick={() => void doRetract()}
                    className="text-xs bg-red-700 text-white rounded px-2 py-0.5 disabled:opacity-50"
                  >
                    {t('shifts.retract.confirm')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setRetractOpen(false)}
                    className="text-xs text-slate-600 border border-slate-300 rounded px-2 py-0.5"
                  >
                    {t('shifts.retract.cancel')}
                  </button>
                </div>
              </div>
            </Dialog>
          )}
        </div>
      )}
    </li>
  );
}

// ---------------------------------------------------------------------------
// Handover notes: one row per note, one form per writable function
// ---------------------------------------------------------------------------

interface NoteRowProps {
  view: HandoverNoteView;
  payload: HandoverNotePayload;
  shiftLabel: (id: string) => string;
  nameOf: (id: string) => string;
  /** Set (string or null) when the note is shown as retracted (D5). */
  retractedReason?: string | null;
  canRetract: boolean;
  onRetract: (entityId: string, reason: string) => Promise<void>;
  actions: ReactNode;
}

function NoteRow({
  view,
  payload,
  shiftLabel,
  nameOf,
  retractedReason,
  canRetract,
  onRetract,
  actions,
}: NoteRowProps) {
  const { t } = useTranslation();
  const [retractOpen, setRetractOpen] = useState(false);
  const [retractReason, setRetractReason] = useState('');

  const doRetract = async () => {
    if (!retractReason.trim()) return;
    await onRetract(view.entityId, retractReason.trim());
  };

  return (
    <li
      data-testid={`note-${view.entityId}`}
      className={`border border-slate-200 rounded p-2 text-sm bg-slate-50 ${
        retractedReason !== undefined ? 'opacity-70' : ''
      }`}
    >
      {retractedReason !== undefined && <RetractedNote reason={retractedReason} />}
      <div className="text-slate-800">
        <span className="font-medium">{nameOf(payload.fromUserId)}</span>
        {' → '}
        {payload.toUserId ? nameOf(payload.toUserId) : t('shifts.note.unspecified')}
        {' · '}
        <span className="text-slate-600">
          {payload.shiftId ? shiftLabel(payload.shiftId) : t('shifts.note.standalone')}
        </span>
      </div>
      <div
        className={`text-slate-800 whitespace-pre-wrap ${
          retractedReason !== undefined ? RETRACTED_TEXT : ''
        }`}
      >
        {payload.text}
      </div>
      <div className="text-xs text-slate-500 flex items-center justify-between gap-2">
        <span>{formatWhen(view.current!.createdAtClient)}</span>
        {actions}
      </div>
      {canRetract && (
        <div className="mt-1 space-y-1">
          <button
            type="button"
            onClick={() => setRetractOpen((v) => !v)}
            className="text-xs text-red-700 border border-red-300 rounded px-2 py-0.5"
          >
            {t('shifts.remove')}
          </button>
          {retractOpen && (
            <Dialog title={t('shifts.retract.title')} onClose={() => setRetractOpen(false)}>
              <div className="space-y-2">
                <input
                  type="text"
                  value={retractReason}
                  onChange={(e) => setRetractReason(e.target.value)}
                  placeholder={t('shifts.retract.reason')}
                  aria-label={t('shifts.retract.reason')}
                  className="w-full border border-red-300 rounded px-2 py-1 text-xs"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={!retractReason.trim()}
                    onClick={() => void doRetract()}
                    className="text-xs bg-red-700 text-white rounded px-2 py-0.5 disabled:opacity-50"
                  >
                    {t('shifts.retract.confirm')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setRetractOpen(false)}
                    className="text-xs text-slate-600 border border-slate-300 rounded px-2 py-0.5"
                  >
                    {t('shifts.retract.cancel')}
                  </button>
                </div>
              </div>
            </Dialog>
          )}
        </div>
      )}
    </li>
  );
}

interface NoteFormProps {
  functionId: string;
  authorId: string;
  shifts: { entityId: string; label: string }[];
  members: MemberRef[];
  onSave: (draft: HandoverNoteDraft, functionId: string) => Promise<void>;
}

function NoteForm({
  functionId,
  authorId,
  shifts,
  members,
  onSave,
}: NoteFormProps) {
  const { t } = useTranslation();
  const [shiftId, setShiftId] = useState('');
  const [toUserId, setToUserId] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const submit = async (e: ReactFormEvent) => {
    e.preventDefault();
    if (!text.trim()) {
      setErr(t('shifts.noteForm.required'));
      return;
    }
    setErr('');
    setBusy(true);
    try {
      await onSave(
        {
          ...(shiftId ? { shiftId } : {}),
          fromUserId: authorId,
          ...(toUserId ? { toUserId } : {}),
          text: text.trim(),
        },
        functionId,
      );
      setShiftId('');
      setToUserId('');
      setText('');
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'save failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={submit}
      className="border border-slate-300 rounded p-3 space-y-2 bg-slate-50"
    >
      <h4 className="text-sm font-semibold text-slate-800">
        {t('shifts.noteForm.title')}
      </h4>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
        <label className="block text-sm">
          <span className="font-medium text-slate-700">
            {t('shifts.noteForm.shift')}
          </span>
          <select
            data-testid={`note-shift-${functionId}`}
            value={shiftId}
            onChange={(e) => setShiftId(e.target.value)}
            className="mt-1 w-full border border-slate-300 rounded px-2 py-1 bg-white"
          >
            <option value="">—</option>
            {shifts.map((s) => (
              <option key={s.entityId} value={s.entityId}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm">
          <span className="font-medium text-slate-700">
            {t('shifts.noteForm.to')}
          </span>
          <select
            data-testid={`note-to-${functionId}`}
            value={toUserId}
            onChange={(e) => setToUserId(e.target.value)}
            className="mt-1 w-full border border-slate-300 rounded px-2 py-1 bg-white"
          >
            <option value="">—</option>
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.displayName ?? m.username}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="block text-sm">
        <span className="font-medium text-slate-700">
          {t('shifts.noteForm.text')}
        </span>
        <textarea
          data-testid={`note-text-${functionId}`}
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={2}
          placeholder={t('shifts.noteForm.textPlaceholder')}
          className="mt-1 w-full border border-slate-300 rounded px-2 py-1"
        />
      </label>
      {err && <div className="text-sm text-red-700">{err}</div>}
      <div>
        <button
          type="submit"
          disabled={busy}
          className="text-sm bg-blue-700 text-white rounded px-3 py-1 disabled:opacity-50"
        >
          {busy ? t('shifts.noteForm.saving') : t('shifts.noteForm.save')}
        </button>
      </div>
    </form>
  );
}
