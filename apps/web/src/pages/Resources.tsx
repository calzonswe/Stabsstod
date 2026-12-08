// Resources — plan.md §5 / M27
//
// "Stab" tab, part 4: resources, staffing and logistics (samordning).
//
// - Resource table: name, type, quantity, unit, location, status
//   (available / deployed / requested / unavailable).
// - Summary per type and per status.
// - Staffing overview: for each function, members assigned vs members on
//   duty (have a shift covering now — both boundaries inclusive).
//
// Permissions (can()): the record's functionId is the function the resource
// belongs to / is requested for. Members of that function edit,
// chief/deputy any, observers see only; retract = author or chief/deputy.

import { useMemo, useState, type ReactNode } from 'react';
import type { FormEvent as ReactFormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ResourceStatus,
  ResourceType,
  RESOURCE_STATUS_ORDER,
  RESOURCE_TYPE_ORDER,
  type RecordEnvelope,
  type Actor,
  type ResourcePayload,
} from '@stabsstod/shared';
import type { LocalStore } from '../localStore.js';
import { useEntityVersions } from '../hooks/useEntityVersions.js';
import { useResources, type ResourceDraft, type ResourceView } from '../hooks/useResources.js';
import { Dialog } from '../components/Dialog.js';
import { EntityActions } from '../components/EntityActions.js';
import { ErrorNotice } from '../components/ErrorNotice.js';
import { resolvePermissions } from '../entityPermissions.js';
import { canEditEntity, canRetractEntity, entityOf, useWriteTarget } from '../writeContext.js';
import { FunctionPicker, WriteHint } from '../components/WriteControls.js';
import { withRetractions } from '../conflictVisibility.js';
import { RetractedNote, RETRACTED_TEXT, ShowRetractedToggle, useShowRetracted } from '../components/Retracted.js';

const RESOURCE_TYPES = ['resource'] as const;
const SHIFT_TYPES = ['shift'] as const;

export interface ResourcesProps {
  store: LocalStore | null;
  incidentId: string;
  authorId: string;
  actor: Actor | null;
  functions: { id: string; name: string }[];
  members: {
    id: string;
    username: string;
    displayName: string | null;
    role: string;
    functionIds: string[];
  }[];
  /** Incident status: a closed incident is read-only (plan.md §7 / M36). */
  incidentStatus?: string;
}

function resourceTypeLabel(type: ResourcePayload['type'], t: (key: string) => string): string {
  return t(`resources.type.${type}`);
}

function resourceStatusLabel(status: ResourcePayload['status'], t: (key: string) => string): string {
  return t(`resources.status.${status}`);
}

export default function Resources({
  store,
  incidentId,
  authorId,
  actor,
  functions,
  members,
  incidentStatus,
}: ResourcesProps) {
  const { t } = useTranslation();
  const {
    resources,
    loading,
    error,
    createResource,
    retractResource,
    refresh,
  } = useResources(store, incidentId, authorId);
  // B9: heads/history for conflict badge + version history.
  const versions = useEntityVersions(store, incidentId, RESOURCE_TYPES);
  const fieldLabels = useMemo(
    () => ({
      name: t('resources.form.name'),
      type: t('resources.form.type'),
      quantity: t('resources.form.quantity'),
      unit: t('resources.form.unit'),
      location: t('resources.form.location'),
      status: t('resources.form.status'),
      notes: t('resources.form.notes'),
    }),
    [t],
  );

  // The record's functionId is the author's own function (chief/deputy →
  // whole incident, or a picked function). B11: decided with the same check
  // the server runs on push.
  const target = useWriteTarget(actor, 'resource', incidentStatus);

  // D5 (§5.2): retracted resources are listed struck through with the
  // reason unless toggled off; a retraction in conflict stays visible (B9).
  // Summaries count live resources only.
  const [showRetracted, setShowRetracted] = useShowRetracted();
  const shown = useMemo(
    () =>
      withRetractions(resources, (id) => versions.get(id), showRetracted).filter((r) => r.current),
    [resources, versions, showRetracted],
  );
  const live = useMemo(() => shown.filter((r) => !r.retracted), [shown]);

  const entityFor = (view: { entityId: string; current: RecordEnvelope | null }) =>
    versions.get(view.entityId) ?? entityOf(view);

  // ------------------------------------------------------------------
  // Staffing overview: functions vs members on duty
  // ------------------------------------------------------------------

  // Current, non-retracted shifts; live (re-read on every store change, D5).
  const shiftVersions = useEntityVersions(store, incidentId, SHIFT_TYPES);
  const shiftRecords = useMemo(
    () =>
      Array.from(shiftVersions.values())
        .filter((v) => !v.retracted && v.current?.kind === 'put')
        .map((v) => ({
          entityId: v.entityId,
          functionId: v.current!.functionId,
          payload: v.current!.payload as { userId: string; start: string; end: string },
        })),
    [shiftVersions],
  );

  const now = Date.now();
  const onDutyUserIds = new Set(
    shiftRecords
      .filter((s) => Date.parse(s.payload.start) <= now && Date.parse(s.payload.end) >= now)
      .map((s) => s.payload.userId),
  );

  const staffing = functions.map((fn) => {
    const fnMembers = members.filter((m) => m.functionIds.includes(fn.id));
    const onDuty = fnMembers.filter((m) => onDutyUserIds.has(m.id)).length;
    return { fn, members: fnMembers, onDuty };
  });

  // ------------------------------------------------------------------
  // Summaries
  // ------------------------------------------------------------------

  const summaryByType = RESOURCE_TYPE_ORDER.map((type) => ({
    type,
    count: live.filter((r) => (r.current!.payload as ResourcePayload).type === type).length,
  }));
  const summaryByStatus = RESOURCE_STATUS_ORDER.map((stat) => ({
    status: stat,
    count: live.filter((r) => (r.current!.payload as ResourcePayload).status === stat).length,
  }));

  const content = (
    <div className="space-y-4">
      <WriteHint reason={target.blockReason} />
      {target.canWrite && (
        <>
          <FunctionPicker
            options={target.options}
            value={target.functionId}
            onChange={target.setFunctionId}
            functions={functions}
          />
          <CreateResourceForm
            onCreated={(draft) => createResource(draft, target.functionId)}
          />
        </>
      )}

      {/* Resource table */}
      <section className="bg-white border border-slate-200 rounded-lg shadow-sm p-4">
        <div className="flex items-center justify-between gap-3 mb-2">
          <h2 className="text-lg font-semibold text-slate-900">{t('resources.table')}</h2>
          <ShowRetractedToggle value={showRetracted} onChange={setShowRetracted} />
        </div>
        {shown.length === 0 ? (
          <div className="text-sm text-slate-500">{t('resources.empty')}</div>
        ) : (
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="text-slate-500 border-b border-slate-200">
                <th scope="col" className="text-left pb-2">{t('resources.col.name')}</th>
                <th scope="col" className="text-left pb-2">{t('resources.col.type')}</th>
                <th scope="col" className="text-left pb-2">{t('resources.col.quantity')}</th>
                <th scope="col" className="text-left pb-2">{t('resources.col.unit')}</th>
                <th scope="col" className="text-left pb-2">{t('resources.col.location')}</th>
                <th scope="col" className="text-left pb-2">{t('resources.col.status')}</th>
                <th scope="col" className="text-left pb-2">{t('resources.form.notes')}</th>
                <th scope="col" className="text-left pb-2">{t('resources.col.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((resource) => (
                <ResourceRow
                  key={resource.entityId}
                  resource={resource}
                  retractedReason={resource.retracted ? resource.retractReason : undefined}
                  canMaintain={!resource.retracted && canEditEntity(
                    actor,
                    'resource',
                    entityFor(resource),
                    undefined,
                    incidentStatus,
                  )}
                  canRetract={canRetractEntity(
                    actor,
                    'resource',
                    entityFor(resource),
                    incidentStatus,
                  )}
                  onRetract={retractResource}
                  t={t}
                  actions={(() => {
                    const v = versions.get(resource.entityId);
                    return v ? (
                      <EntityActions
                        entity={v}
                        fieldLabels={fieldLabels}
                        {...resolvePermissions(actor, v, { incidentStatus })}
                        store={store}
                        actorUserId={authorId}
                      />
                    ) : null;
                  })()}
                />
              ))}
            </tbody>
          </table>
        )}
      </section>

      {/* Summary per type and per status */}
      <section className="bg-white border border-slate-200 rounded-lg shadow-sm p-4">
        <h2 className="text-lg font-semibold text-slate-900 mb-3">
          {t('resources.summary')}
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-700 mb-2">
              {t('resources.summaryByType')}
            </h3>
            <ul className="space-y-1">
              {summaryByType.map((s) => (
                <li key={s.type} className="text-sm flex justify-between">
                  <span>{resourceTypeLabel(s.type, t)}</span>
                  <span className="text-slate-500">{s.count}</span>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="text-sm font-semibold text-slate-700 mb-2">
              {t('resources.summaryByStatus')}
            </h3>
            <ul className="space-y-1">
              {summaryByStatus.map((s) => (
                <li key={s.status} className="text-sm flex justify-between">
                  <span>{resourceStatusLabel(s.status, t)}</span>
                  <span className="text-slate-500">{s.count}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* Staffing overview */}
      <section className="bg-white border border-slate-200 rounded-lg shadow-sm p-4">
        <h2 className="text-lg font-semibold text-slate-900 mb-3">
          {t('resources.staffing')}
        </h2>
        <table className="w-full text-sm border-collapse">
          <thead>
            <tr className="text-slate-500 border-b border-slate-200">
              <th scope="col" className="text-left pb-2">{t('resources.col.function')}</th>
              <th scope="col" className="text-left pb-2">{t('resources.col.members')}</th>
              <th scope="col" className="text-left pb-2">{t('resources.col.onDuty')}</th>
            </tr>
          </thead>
          <tbody>
            {staffing.map((s) => (
              <tr key={s.fn.id} className="border-b border-slate-100">
                <td className="py-2 text-slate-800">{s.fn.name}</td>
                <td className="py-2 text-slate-700">{s.members.length}</td>
                <td className="py-2 text-slate-700">
                  {s.onDuty} / {s.members.length}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-xs text-slate-500">
          {t('resources.staffingHint')}
        </p>
      </section>
    </div>
  );

  if (loading) {
    return <div className="text-center py-6 text-slate-500">{t('resources.loading')}</div>;
  }

  if (error) {
    return <ErrorNotice message={error} onRetry={() => void refresh()} />;
  }

  return content;
}

// ---------------------------------------------------------------------------
// Resource row — own component so retract state (useState) lives at hook top level
// ---------------------------------------------------------------------------

interface ResourceRowProps {
  resource: ResourceView;
  /** Set (string or null) when the resource is shown as retracted (D5). */
  retractedReason?: string | null;
  canMaintain: boolean;
  canRetract: boolean;
  onRetract: (entityId: string, reason: string) => Promise<void>;
  t: (key: string) => string;
  /** Conflict badge + version history (B9). */
  actions: ReactNode;
}

function ResourceRow({
  resource,
  retractedReason,
  canMaintain,
  canRetract,
  onRetract,
  t,
  actions,
}: ResourceRowProps) {
  const [retractOpen, setRetractOpen] = useState(false);
  const [retractReason, setRetractReason] = useState('');

  const payload = (resource.current!.payload as ResourcePayload);

  const doRetract = async () => {
    if (!retractReason.trim()) return;
    await onRetract(resource.entityId, retractReason.trim());
  };

  return (
    <tr
      key={resource.entityId}
      data-testid={`resource-row-${resource.entityId}`}
      className={`border-b border-slate-100 ${
        retractedReason !== undefined ? `opacity-70 ${RETRACTED_TEXT}` : ''
      }`}
    >
      <td className="py-2 text-slate-800">
        {payload.name}
        {retractedReason !== undefined && (
          <div>
            <RetractedNote reason={retractedReason} />
          </div>
        )}
        <div>{actions}</div>
      </td>
      <td className="py-2 text-slate-700">
        {resourceTypeLabel(payload.type, t)}
      </td>
      <td className="py-2 text-slate-700">{payload.quantity}</td>
      <td className="py-2 text-slate-700">{payload.unit ?? '—'}</td>
      <td className="py-2 text-slate-700">{payload.location ?? '—'}</td>
      <td className="py-2">
        <span
          className={`inline-block px-2 py-0.5 rounded text-xs font-medium ${
            payload.status === 'available'
              ? 'bg-emerald-100 text-emerald-700'
              : payload.status === 'deployed'
                ? 'bg-blue-100 text-blue-700'
                : payload.status === 'requested'
                  ? 'bg-amber-100 text-amber-700'
                  : 'bg-slate-100 text-slate-700'
          }`}
        >
          {resourceStatusLabel(payload.status, t)}
        </span>
      </td>
      <td className="py-2 text-slate-700">{payload.notes ?? '—'}</td>
      <td className="py-2">
        {canMaintain && canRetract && (
          <div className="space-y-1">
            <button
              type="button"
              onClick={() => setRetractOpen((v) => !v)}
              data-testid={`resource-retract-toggle-${resource.entityId}`}
              className="text-xs text-red-700 border border-red-300 rounded px-2 py-0.5"
            >
              {t('resources.remove')}
            </button>
            {retractOpen && (
              <Dialog title={t('resources.retract.title')} onClose={() => setRetractOpen(false)}>
                <div className="space-y-2">
                  <input
                    type="text"
                    value={retractReason}
                    onChange={(e) => setRetractReason(e.target.value)}
                    placeholder={t('resources.retract.reason')}
                    aria-label={t('resources.retract.reason')}
                    className="w-full border border-red-300 rounded px-2 py-1 text-xs"
                  />
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={!retractReason.trim()}
                      onClick={() => void doRetract()}
                      className="text-xs bg-red-700 text-white rounded px-2 py-0.5 disabled:opacity-50"
                      data-testid={`resource-retract-confirm-${resource.entityId}`}
                    >
                      {t('resources.retract.confirm')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setRetractOpen(false)}
                      className="text-xs text-slate-600 border border-slate-300 rounded px-2 py-0.5"
                    >
                      {t('resources.retract.cancel')}
                    </button>
                  </div>
                </div>
              </Dialog>
            )}
          </div>
        )}
      </td>
    </tr>
  );
}

// ---------------------------------------------------------------------------
// Create form
// ---------------------------------------------------------------------------

interface CreateResourceFormProps {
  onCreated: (draft: ResourceDraft) => Promise<void>;
}

function CreateResourceForm({ onCreated }: CreateResourceFormProps) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [type, setType] = useState<ResourcePayload['type']>(ResourceType.other);
  const [quantity, setQuantity] = useState(1);
  const [unit, setUnit] = useState('');
  const [location, setLocation] = useState('');
  const [status, setStatus] = useState<ResourcePayload['status']>(ResourceStatus.available);
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const submit = async (e: ReactFormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setErr(t('resources.form.required'));
      return;
    }
    setErr('');
    setBusy(true);
    try {
      await onCreated({
        name: name.trim(),
        type,
        quantity,
        unit: unit.trim() || undefined,
        location: location.trim() || undefined,
        status,
        notes: notes.trim() || undefined,
      });
      setName('');
      setQuantity(1);
      setUnit('');
      setLocation('');
      setStatus(ResourceStatus.available);
      setNotes('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={submit}
      className="bg-white border border-slate-200 rounded-lg shadow-sm p-4"
    >
      <h3 className="text-lg font-semibold text-slate-900 mb-2">
        {t('resources.create')}
      </h3>
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-2">
        <input
          type="text"
          data-testid="resource-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={t('resources.form.name')}
          aria-label={t('resources.form.name')}
          className="border border-slate-300 rounded px-2 py-1 text-sm"
        />
        <select
          data-testid="resource-type"
          value={type}
          onChange={(e) => setType(e.target.value as ResourcePayload['type'])}
          aria-label={t('resources.form.type')}
          className="border border-slate-300 rounded px-2 py-1 text-sm"
        >
          {RESOURCE_TYPE_ORDER.map((ty) => (
            <option key={ty} value={ty}>
              {t(`resources.type.${ty}`)}
            </option>
          ))}
        </select>
        <input
          type="number"
          data-testid="resource-quantity"
          value={quantity}
          onChange={(e) => setQuantity(Math.max(0, parseInt(e.target.value, 10) || 0))}
          placeholder={t('resources.form.quantity')}
          aria-label={t('resources.form.quantity')}
          className="border border-slate-300 rounded px-2 py-1 text-sm"
        />
        <input
          type="text"
          data-testid="resource-unit"
          value={unit}
          onChange={(e) => setUnit(e.target.value)}
          placeholder={t('resources.form.unit')}
          aria-label={t('resources.form.unit')}
          className="border border-slate-300 rounded px-2 py-1 text-sm"
        />
        <input
          type="text"
          data-testid="resource-location"
          value={location}
          onChange={(e) => setLocation(e.target.value)}
          placeholder={t('resources.form.location')}
          aria-label={t('resources.form.location')}
          className="border border-slate-300 rounded px-2 py-1 text-sm"
        />
        <select
          data-testid="resource-status"
          value={status}
          onChange={(e) => setStatus(e.target.value as ResourcePayload['status'])}
          aria-label={t('resources.form.status')}
          className="border border-slate-300 rounded px-2 py-1 text-sm"
        >
          {RESOURCE_STATUS_ORDER.map((st) => (
            <option key={st} value={st}>
              {t(`resources.status.${st}`)}
            </option>
          ))}
        </select>
        <input
          type="text"
          data-testid="resource-notes"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder={t('resources.form.notes')}
          aria-label={t('resources.form.notes')}
          className="border border-slate-300 rounded px-2 py-1 text-sm"
        />
      </div>
      {err && <div className="text-sm text-red-700 mt-1">{err}</div>}
      <div className="mt-2">
        <button
          type="submit"
          disabled={busy}
          className="text-sm bg-emerald-700 text-white rounded px-3 py-1.5 disabled:opacity-50"
        >
          {busy ? t('resources.form.saving') : t('resources.form.save')}
        </button>
      </div>
    </form>
  );
}
