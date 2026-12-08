// MissionDirection — plan.md §5 / M20
//
// Two modules in the "Inriktning" tab:
//   Mission — editor (content, staff should do / should not do, deadline),
//             writable by decision_maker / chief_of_staff / deputy_chief
//             (gated with can()); "Acknowledge — same understanding" by the
//             chief of staff (creates a new version).
//   Direction — desired vs actual side by side with divergence note,
//             writable by chief_of_staff / deputy_chief (gated with can()).
// Observers and other roles see read-only content.

import { formatDateTime, fromDateTimeLocal, toDateTimeLocal, useDisplayTimeZone } from '../time.js';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Actor, CanContext } from '@stabsstod/shared';
import type { LocalStore } from '../localStore.js';
import {
  useMission,
  useDirection,
  type MissionPayloadShape,
} from '../hooks/useMissionDirection.js';
import { EntityActions } from '../components/EntityActions.js';
import { resolvePermissions } from '../entityPermissions.js';
import { canCreate, canEditEntity, canRetractEntity } from '../writeContext.js';
import { RetractDialog, RetractedNote, RETRACTED_TEXT } from '../components/Retracted.js';
import { retractReasonOf } from '../conflictVisibility.js';
import { AcknowledgeMissionButton } from '../components/AcknowledgeMissionButton.js';
import { ErrorNotice } from '../components/ErrorNotice.js';

export interface MissionDirectionProps {
  store: LocalStore | null;
  incidentId: string;
  authorId: string;
  actor: Actor | null;
  /** Incident status: a closed incident is read-only (plan.md §7 / M36). */
  incidentStatus?: string;
}

export default function MissionDirection({
  store,
  incidentId,
  authorId,
  actor,
  incidentStatus,
}: MissionDirectionProps) {
  // B11: same check as the server's push (canPushRecord), incl. closed incident.
  const canWriteMission = canCreate(
    actor,
    { entityType: 'mission', functionId: null, payload: {}, kind: 'put' },
    incidentStatus,
  );
  const canWriteDirection = canCreate(
    actor,
    { entityType: 'direction', functionId: null, payload: {}, kind: 'put' },
    incidentStatus,
  );
  const context = { incidentStatus };

  return (
    <div className="space-y-6">
      <MissionSection
        store={store}
        incidentId={incidentId}
        authorId={authorId}
        canWrite={canWriteMission}
        incidentStatus={incidentStatus}
        actor={actor}
        context={context}
      />
      <DirectionSection
        store={store}
        incidentId={incidentId}
        authorId={authorId}
        canWrite={canWriteDirection}
        actor={actor}
        context={context}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------

function MissionSection({
  store,
  incidentId,
  authorId,
  canWrite,
  incidentStatus,
  actor,
  context,
}: {
  store: LocalStore | null;
  incidentId: string;
  authorId: string;
  canWrite: boolean;
  incidentStatus?: string;
  actor: Actor | null;
  context: CanContext;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'en' ? 'en' : 'sv';
  const tz = useDisplayTimeZone();
  const { mission, loading, error, saveMission, retractMission, refresh } = useMission(
    store,
    incidentId,
    authorId,
  );
  const fieldLabels = useMemo(
    () => ({
      content: t('mission.form.content'),
      staffShouldDo: t('mission.staffShouldDo'),
      staffShouldNotDo: t('mission.staffShouldNotDo'),
      deadline: t('mission.deadline'),
      issuedBy: t('mission.field.issuedBy'),
      'acknowledgedByChief.userId': t('mission.field.acknowledgedBy'),
      'acknowledgedByChief.at': t('mission.field.acknowledgedAt'),
    }),
    [t],
  );

  const [editing, setEditing] = useState(false);
  const [content, setContent] = useState('');
  const [shouldDo, setShouldDo] = useState('');
  const [shouldNotDo, setShouldNotDo] = useState('');
  const [deadline, setDeadline] = useState('');
  const [saving, setSaving] = useState(false);
  const [retractOpen, setRetractOpen] = useState(false);
  // F1 (D5 fix round 1): the heads when editing started become the saved
  // version's parents, so a version that arrives meanwhile is a conflict.
  const [base, setBase] = useState<string[] | null>(null);
  const headsKey = (mission?.heads ?? []).map((h) => h.id).sort().join(',');
  function toggleEditor() {
    if (editing) {
      setEditing(false);
      setBase(null);
    } else {
      setBase((mission?.heads ?? []).map((h) => h.id));
      setEditing(true);
    }
  }

  // A retracted mission is displayed with its last put (§5.2, D5).
  const payload = (mission?.retracted ? mission.lastPut : mission?.current)?.payload as
    | MissionPayloadShape
    | undefined;
  const canRetract =
    !!mission && !mission.retracted && canRetractEntity(actor, 'mission', mission, incidentStatus);
  // The edit button shows only if saving a full edit would be accepted: the
  // chief of staff may only acknowledge (plan §7), so no editor for the chief.
  const canEdit = mission
    ? canEditEntity(
        actor,
        'mission',
        mission,
        { ...(payload ?? {}), acknowledgedByChief: undefined, issuedBy: authorId },
        context.incidentStatus,
      )
    : canWrite;
  const acknowledged = mission?.retracted ? undefined : payload?.acknowledgedByChief;

  // Fill the editor from the latest version — never while the user is
  // editing (D5: every store change used to reset unsaved typing).
  useEffect(() => {
    if (editing) return;
    const p = mission?.lastPut?.payload as MissionPayloadShape | undefined;
    if (p) {
      setContent(p.content ?? '');
      setShouldDo(p.staffShouldDo ?? '');
      setShouldNotDo(p.staffShouldNotDo ?? '');
      setDeadline(
        p.deadline ? toDateTimeLocal(p.deadline, tz) : '',
      );
    }
  }, [mission?.lastPut?.id, mission, tz, editing]);

  async function handleSave() {
    if (saving || !content.trim()) return;
    setSaving(true);
    try {
      await saveMission({
        content: content.trim(),
        staffShouldDo: shouldDo.trim() || undefined,
        staffShouldNotDo: shouldNotDo.trim() || undefined,
        deadline: deadline ? fromDateTimeLocal(deadline, tz) : undefined,
        issuedBy: authorId,
      }, base ?? undefined);
      setEditing(false);
      setBase(null);
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return <div className="text-center py-10">{t('mission.loading')}</div>;
  }

  return (
    <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
      {error && <ErrorNotice message={error} onRetry={() => void refresh()} />}
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-slate-900">{t('mission.title')}</h2>
        <div className="flex gap-2 items-center">
          {mission && (
            <EntityActions
              entity={mission}
              fieldLabels={fieldLabels}
              {...resolvePermissions(actor, mission, context)}
              store={store}
              actorUserId={authorId}
            />
          )}
          {canEdit && (
            <button
              onClick={toggleEditor}
              className="px-3 py-1.5 text-sm border border-slate-300 rounded hover:bg-slate-50"
            >
              {editing ? t('mission.closeEditor') : t('mission.edit')}
            </button>
          )}
          {canRetract && !editing && (
            <button
              onClick={() => setRetractOpen(true)}
              aria-label={t('mission.retract')}
              className="px-3 py-1.5 text-sm border border-red-200 text-red-600 rounded hover:bg-red-50"
            >
              {t('history.retract')}
            </button>
          )}
          {!editing && (
            <AcknowledgeMissionButton
              store={store}
              incidentId={incidentId}
              actor={actor}
              incidentStatus={incidentStatus}
            />
          )}
        </div>
      </div>

      {mission?.retracted && (
        <div className="rounded bg-red-50 border border-red-100 px-3 py-2 text-xs text-red-700 space-y-1">
          <div>{t('mission.retractedNotice')}</div>
          <RetractedNote reason={retractReasonOf(mission.current)} />
        </div>
      )}
      {retractOpen && (
        <RetractDialog
          title={t('mission.retract')}
          onConfirm={retractMission}
          onClose={() => setRetractOpen(false)}
        />
      )}

      {acknowledged && (
        <div className="rounded bg-green-50 border border-green-200 px-3 py-2 text-xs text-green-700">
          {t('mission.acknowledgedNotice')}
        </div>
      )}

      {!editing && (payload || !canEdit) && (
        <div className={`space-y-2 text-sm ${mission?.retracted ? `opacity-60 ${RETRACTED_TEXT}` : ''}`}>
          {payload ? (
            <>
              <div className="text-slate-900">
                {payload.content}
              </div>
              {payload.staffShouldDo && (
                <p>
                  <span className="font-medium text-slate-700">
                    {t('mission.staffShouldDo')}:
                  </span>{' '}
                  {payload.staffShouldDo}
                </p>
              )}
              {payload.staffShouldNotDo && (
                <p>
                  <span className="font-medium text-slate-700">
                    {t('mission.staffShouldNotDo')}:
                  </span>{' '}
                  {payload.staffShouldNotDo}
                </p>
              )}
              {payload.deadline && (
                <p className="text-xs text-red-700">
                  {t('mission.deadline')}: {formatDateTime(payload.deadline, lang, tz)}
                </p>
              )}
            </>
          ) : (
            <div className="text-slate-500">{t('mission.noMission')}</div>
          )}
        </div>
      )}

      {!editing && !payload && canEdit && (
        <div className="text-slate-500 text-sm">{t('mission.noMission')}</div>
      )}

      {editing && base !== null && [...base].sort().join(',') !== headsKey && (
        <p className="rounded bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-800" role="status">
          {t('editor.newerVersion')}
        </p>
      )}
      {editing && (
        <div className="space-y-3">
          <textarea
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder={t('mission.form.content')}
            aria-label={t('mission.form.content')}
            rows={2}
            required
            className="w-full px-3 py-2 border border-slate-300 rounded text-sm"
          />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <label className="block">
              <span className="block text-xs font-medium text-slate-600 mb-1">
                {t('mission.staffShouldDo')}
              </span>
              <textarea
                value={shouldDo}
                onChange={(e) => setShouldDo(e.target.value)}
                rows={2}
                className="w-full px-3 py-2 border border-slate-300 rounded text-sm"
              />
            </label>
            <label className="block">
              <span className="block text-xs font-medium text-slate-600 mb-1">
                {t('mission.staffShouldNotDo')}
              </span>
              <textarea
                value={shouldNotDo}
                onChange={(e) => setShouldNotDo(e.target.value)}
                rows={2}
                className="w-full px-3 py-2 border border-slate-300 rounded text-sm"
              />
            </label>
          </div>
          <label className="block">
            <span className="block text-xs font-medium text-slate-600 mb-1">
              {t('mission.deadline')}
            </span>
            <input
              type="datetime-local"
              value={deadline}
              onChange={(e) => setDeadline(e.target.value)}
              className="px-3 py-2 border border-slate-300 rounded text-sm bg-white"
            />
          </label>
          <div className="flex justify-end">
            <button
              onClick={() => void handleSave()}
              disabled={saving || !content.trim()}
              className="px-4 py-2 bg-indigo-600 text-white text-sm rounded hover:bg-indigo-700 disabled:opacity-50"
            >
              {saving ? t('mission.form.saving') : t('mission.form.save')}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------

function DirectionSection({
  store,
  incidentId,
  authorId,
  canWrite,
  actor,
  context,
}: {
  store: LocalStore | null;
  incidentId: string;
  authorId: string;
  canWrite: boolean;
  actor: Actor | null;
  context: CanContext;
}) {
  const { t } = useTranslation();
  const { direction, loading, error, saveDirection, retractDirection, refresh } = useDirection(
    store,
    incidentId,
    authorId,
  );
  const fieldLabels = useMemo(
    () => ({
      desired: t('direction.desired'),
      actual: t('direction.actual'),
      divergenceNote: t('direction.divergenceNote'),
      validFrom: t('direction.field.validFrom'),
    }),
    [t],
  );

  const [editing, setEditing] = useState(false);
  const [desired, setDesired] = useState('');
  const [actual, setActual] = useState('');
  const [divergenceNote, setDivergenceNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [retractOpen, setRetractOpen] = useState(false);
  const [base, setBase] = useState<string[] | null>(null); // F1, see mission
  const headsKey = (direction?.heads ?? []).map((h) => h.id).sort().join(',');
  function toggleEditor() {
    if (editing) {
      setEditing(false);
      setBase(null);
    } else {
      setBase((direction?.heads ?? []).map((h) => h.id));
      setEditing(true);
    }
  }
  const canRetract =
    !!direction &&
    !direction.retracted &&
    canRetractEntity(actor, 'direction', direction, context.incidentStatus);

  const payload = direction?.lastPut?.payload as
    | { desired?: string; actual?: string; divergenceNote?: string }
    | undefined;

  useEffect(() => {
    if (editing) return; // never overwrite unsaved typing (D5)
    if (payload) {
      setDesired(payload.desired ?? '');
      setActual(payload.actual ?? '');
      setDivergenceNote(payload.divergenceNote ?? '');
    }
  }, [direction?.lastPut?.id, direction, editing]);

  async function handleSave() {
    if (saving || !desired.trim()) return;
    setSaving(true);
    try {
      await saveDirection({
        desired: desired.trim(),
        actual: actual.trim() || undefined,
        divergenceNote: divergenceNote.trim() || undefined,
        validFrom: new Date().toISOString(),
      }, base ?? undefined);
      setEditing(false);
      setBase(null);
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return <div className="text-center py-10">{t('direction.loading')}</div>;
  }

  return (
    <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
      {error && <ErrorNotice message={error} onRetry={() => void refresh()} />}
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-slate-900">{t('direction.title')}</h2>
        <div className="flex gap-2 items-center">
          {direction && (
            <EntityActions
              entity={direction}
              fieldLabels={fieldLabels}
              {...resolvePermissions(actor, direction, context)}
              store={store}
              actorUserId={authorId}
            />
          )}
          {canWrite && (
            <button
              onClick={toggleEditor}
              className="px-3 py-1.5 text-sm border border-slate-300 rounded hover:bg-slate-50"
            >
              {editing ? t('direction.closeEditor') : t('direction.edit')}
            </button>
          )}
          {canRetract && !editing && (
            <button
              onClick={() => setRetractOpen(true)}
              aria-label={t('direction.retract')}
              className="px-3 py-1.5 text-sm border border-red-200 text-red-600 rounded hover:bg-red-50"
            >
              {t('history.retract')}
            </button>
          )}
        </div>
      </div>
      {direction?.retracted && (
        <div className="rounded bg-red-50 border border-red-100 px-3 py-2 text-xs text-red-700 space-y-1">
          <div>{t('direction.retractedNotice')}</div>
          <RetractedNote reason={retractReasonOf(direction.current)} />
        </div>
      )}
      {retractOpen && (
        <RetractDialog
          title={t('direction.retract')}
          onConfirm={retractDirection}
          onClose={() => setRetractOpen(false)}
        />
      )}

      {!editing && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="border border-emerald-200 bg-emerald-50/50 rounded p-3">
            <h3 className="text-xs font-semibold text-emerald-700 mb-1">
              {t('direction.desired')}
            </h3>
            <p className={`text-sm text-slate-900 ${direction?.retracted ? `${RETRACTED_TEXT} opacity-60` : ''}`}>
              {payload?.desired ?? t('direction.noDirection')}
            </p>
          </div>
          <div className="border border-sky-200 bg-sky-50/50 rounded p-3">
            <h3 className="text-xs font-semibold text-sky-700 mb-1">
              {t('direction.actual')}
            </h3>
            <p className={`text-sm text-slate-900 ${direction?.retracted ? `${RETRACTED_TEXT} opacity-60` : ''}`}>
              {payload?.actual || t('direction.noActual')}
            </p>
          </div>
        </div>
      )}

      {payload?.divergenceNote && !editing && (
        <div className="rounded bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-800">
          <span className="font-medium">{t('direction.divergence')}:</span>{' '}
          {payload.divergenceNote}
        </div>
      )}

      {editing && base !== null && [...base].sort().join(',') !== headsKey && (
        <p className="rounded bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-800" role="status">
          {t('editor.newerVersion')}
        </p>
      )}
      {editing && (
        <div className="space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <label className="block">
              <span className="block text-xs font-medium text-slate-600 mb-1">
                {t('direction.desired')}
              </span>
              <textarea
                value={desired}
                onChange={(e) => setDesired(e.target.value)}
                rows={3}
                required
                className="w-full px-3 py-2 border border-slate-300 rounded text-sm"
              />
            </label>
            <label className="block">
              <span className="block text-xs font-medium text-slate-600 mb-1">
                {t('direction.actual')}
              </span>
              <textarea
                value={actual}
                onChange={(e) => setActual(e.target.value)}
                rows={3}
                className="w-full px-3 py-2 border border-slate-300 rounded text-sm"
              />
            </label>
          </div>
          <label className="block">
            <span className="block text-xs font-medium text-slate-600 mb-1">
              {t('direction.divergenceNote')}
            </span>
            <textarea
              value={divergenceNote}
              onChange={(e) => setDivergenceNote(e.target.value)}
              rows={2}
              className="w-full px-3 py-2 border border-slate-300 rounded text-sm"
            />
          </label>
          <div className="flex justify-end">
            <button
              onClick={() => void handleSave()}
              disabled={saving || !desired.trim()}
              className="px-4 py-2 bg-indigo-600 text-white text-sm rounded hover:bg-indigo-700 disabled:opacity-50"
            >
              {saving ? t('direction.form.saving') : t('direction.form.save')}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
