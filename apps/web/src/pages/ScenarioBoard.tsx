// ScenarioBoard — plan.md §5 / M19
//
// Scenarios grouped by horizon (hours / 2 days / 2 weeks / custom) ×
// likelihood (probable / possible). Create/edit forms share one dialog;
// retract with mandatory reason. Retracted scenarios are hidden from the
// grid (they remain in history).

import { useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  groupScenarios,
  LIKELIHOOD_ORDER,
  type Actor,
  type TaskPayload,
} from '@stabsstod/shared';
import type { LocalStore } from '../localStore.js';
import {
  useScenarios,
  type ScenarioDraft,
  type ScenarioHorizon,
  type ScenarioView,
} from '../hooks/useScenarios.js';
import { useTasks } from '../hooks/useTasks.js';
import { Dialog } from '../components/Dialog.js';
import { EntityActions } from '../components/EntityActions.js';
import { ErrorNotice } from '../components/ErrorNotice.js';
import { resolvePermissions } from '../entityPermissions.js';
import { canEditEntity, canRetractEntity, useWriteTarget } from '../writeContext.js';
import { FunctionPicker, WriteHint } from '../components/WriteControls.js';
import { withRetractions } from '../conflictVisibility.js';
import { RetractedNote, RETRACTED_TEXT, ShowRetractedToggle, useShowRetracted } from '../components/Retracted.js';

export interface ScenarioBoardProps {
  store: LocalStore | null;
  incidentId: string;
  authorId: string;
  onTaskClick?: (taskId: string) => void;
  /** Incident membership of the signed-in user; gates conflict resolution. */
  actor?: Actor | null;
  /** Incident status: a closed incident is read-only (plan.md §7 / M36). */
  incidentStatus?: string;
  /** Incident functions (names for the function picker). */
  functions?: { id: string; name: string }[];
}

export default function ScenarioBoard({
  store,
  incidentId,
  authorId,
  onTaskClick,
  actor = null,
  incidentStatus,
  functions,
}: ScenarioBoardProps) {
  const { t } = useTranslation();
  const target = useWriteTarget(actor, 'scenario', incidentStatus);
  const fieldLabels = useMemo(
    () => ({
      title: t('scenarios.form.title'),
      description: t('scenarios.form.description'),
      implications: t('scenarios.form.implications'),
      horizon: t('scenarios.form.horizon'),
      customHorizon: t('scenarios.field.customHorizon'),
      likelihood: t('scenarios.form.likelihood'),
      contingencyPlan: t('scenarios.field.contingencyPlan'),
      taskId: t('scenarios.linkedTask'),
    }),
    [t],
  );
  const { scenarios, loading, error, createScenario, editScenario, retractScenario, refresh } =
    useScenarios(store, incidentId, authorId);
  // Real entity link (M22): scenario taskId points to a task entity.
  const { tasks } = useTasks(store, incidentId, authorId);
  const taskTitles = useMemo(
    () =>
      new Map(
        tasks
          .filter((v) => !v.retracted && v.current)
          .map((v) => [
            v.entityId,
            ((v.current?.payload as TaskPayload | undefined)?.title ??
              v.entityId) as string,
          ]),
      ),
    [tasks],
  );

  // editing = entityId of an existing scenario, null = closed, 'new' = create.
  const [dialog, setDialog] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [implications, setImplications] = useState('');
  const [horizon, setHorizon] = useState<ScenarioHorizon>('two_days');
  const [customHorizon, setCustomHorizon] = useState('');
  const [likelihood, setLikelihood] = useState<'probable' | 'possible'>('probable');
  const [contingencyPlan, setContingencyPlan] = useState('');
  const [taskId, setTaskId] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [retractFor, setRetractFor] = useState<string | null>(null);
  const [retractReason, setRetractReason] = useState('');

  // D5 (§5.2): retracted scenarios are shown struck through with the reason
  // unless toggled off; a conflicted retraction always stays visible (B9).
  const [showRetracted, setShowRetracted] = useShowRetracted();
  const active = useMemo(
    () => withRetractions(scenarios, (id) => scenarios.find((x) => x.entityId === id), showRetracted),
    [scenarios, showRetracted],
  );
  const groups = useMemo(
    () =>
      groupScenarios(
        active.map((view) => {
          const p = view.lastPut?.payload as
            | { horizon?: ScenarioHorizon; likelihood?: 'probable' | 'possible' }
            | undefined;
          return {
            view,
            horizon: p?.horizon ?? 'custom',
            likelihood: p?.likelihood ?? 'probable',
          };
        }),
      ),
    [active],
  );

  function openCreate() {
    setTitle('');
    setDescription('');
    setImplications('');
    setHorizon('two_days');
    setCustomHorizon('');
    setLikelihood('probable');
    setContingencyPlan('');
    setTaskId('');
    setDialog('new');
  }

  function openEdit(view: ScenarioView) {
    const p = view.lastPut?.payload as
      | (ScenarioDraft & { text?: never })
      | undefined;
    setTitle(p?.title ?? '');
    setDescription(p?.description ?? '');
    setImplications(p?.implications ?? '');
    setHorizon(p?.horizon ?? 'two_days');
    setCustomHorizon(p?.customHorizon ?? '');
    setLikelihood(p?.likelihood ?? 'probable');
    setContingencyPlan(p?.contingencyPlan ?? '');
    setTaskId(p?.taskId ?? '');
    setDialog(view.entityId);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!title.trim() || submitting || !dialog) return;
    setSubmitting(true);
    try {
      const draft: ScenarioDraft = {
        title: title.trim(),
        description: description.trim(),
        implications: implications.trim() || undefined,
        horizon,
        customHorizon: horizon === 'custom' ? customHorizon.trim() || undefined : undefined,
        likelihood,
        contingencyPlan: contingencyPlan.trim() || undefined,
        taskId: taskId.trim() || undefined,
      };
      if (dialog === 'new') {
        await createScenario(draft, target.functionId);
      } else {
        await editScenario(dialog, draft);
      }
      setDialog(null);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRetract(entityId: string) {
    if (!retractReason.trim()) return;
    await retractScenario(entityId, retractReason.trim());
    setRetractFor(null);
    setRetractReason('');
  }

  if (loading) {
    return <div className="text-center py-10">{t('scenarios.loading')}</div>;
  }

  return (
    <div className="space-y-4">
      {error && <ErrorNotice message={error} onRetry={() => void refresh()} />}

      <div className="flex items-center justify-between gap-4">
        <h2 className="text-lg font-semibold text-slate-900">{t('scenarios.title')}</h2>
        <button
          onClick={openCreate}
          disabled={!target.canWrite}
          className="px-3 py-1.5 bg-indigo-600 text-white text-sm rounded hover:bg-indigo-700 transition-colors disabled:opacity-50"
        >
          {t('scenarios.createScenario')}
        </button>
      </div>
      <WriteHint reason={target.blockReason} />
      <ShowRetractedToggle value={showRetracted} onChange={setShowRetracted} />

      {/* Grid: one row per horizon, two likelihood columns */}
      {groups.length === 0 ? (
        <div className="text-center py-8 text-slate-500 border border-dashed border-slate-200 rounded">
          {t('scenarios.empty')}
        </div>
      ) : (
        <div className="space-y-4">
          {groups.map((group) => (
            <div key={group.horizon} className="bg-white border border-slate-200 rounded-lg p-3">
              <h3 className="text-sm font-semibold text-slate-700 mb-2">
                {t(`scenarios.horizon.${group.horizon}`)}
                {group.horizon === 'custom' && (
                  <span className="text-xs font-normal text-slate-500">
                    {' '}
                    — {customHorizonLabel(active, group.horizon)}
                  </span>
                )}
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {LIKELIHOOD_ORDER.map((lik) => {
                  const items =
                    lik === 'probable' ? group.probable : group.possible;
                  return (
                    <div key={lik} className="border border-slate-100 rounded p-2 bg-slate-50/50">
                      <div className="text-xs font-medium text-slate-500 mb-1">
                        {t(`scenarios.likelihood.${lik}`)}
                      </div>
                      <div className="space-y-2">
                        {items.length === 0 ? (
                          <div className="text-xs text-slate-400 py-2 text-center">
                            {t('scenarios.columnEmpty')}
                          </div>
                        ) : (
                          items.map(({ view }) => (
                            <ScenarioCard
                              key={view.entityId}
                              view={view}
                              actions={
                                <EntityActions
                                  entity={view}
                                  fieldLabels={fieldLabels}
                                  {...resolvePermissions(actor, view, { incidentStatus })}
                                  store={store}
                                  actorUserId={authorId}
                                />
                              }
                              retractReason={view.retracted ? view.retractReason : undefined}
                              canEdit={!view.retracted && canEditEntity(actor, 'scenario', view, undefined, incidentStatus)}
                              canRetract={!view.retracted && canRetractEntity(actor, 'scenario', view, incidentStatus)}
                              onEdit={() => openEdit(view)}
                              onRetract={() => {
                                setRetractFor(view.entityId);
                                setRetractReason('');
                              }}
                              taskTitle={
                                (() => {
                                  const tp = view.lastPut?.payload as
                                    | { taskId?: string }
                                    | undefined;
                                  return tp?.taskId
                                    ? taskTitles.get(tp.taskId) ?? null
                                    : null;
                                })()
                              }
                              onTaskClick={onTaskClick}
                            />
                          ))
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Create/edit dialog */}
      {dialog && (
        <Dialog
          title={
            dialog === 'new'
              ? t('scenarios.createScenario')
              : t('scenarios.editScenario')
          }
          onClose={() => setDialog(null)}
          widthClass="max-w-lg"
        >
          <form onSubmit={handleSubmit} className="space-y-3">
            {dialog === 'new' && (
              <FunctionPicker
                options={target.options}
                value={target.functionId}
                onChange={target.setFunctionId}
                functions={functions}
              />
            )}
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t('scenarios.form.title')}
              aria-label={t('scenarios.form.title')}
              required
              className="w-full px-3 py-2 border border-slate-300 rounded text-sm"
            />
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t('scenarios.form.description')}
              aria-label={t('scenarios.form.description')}
              rows={2}
              required
              className="w-full px-3 py-2 border border-slate-300 rounded text-sm"
            />
            <textarea
              value={implications}
              onChange={(e) => setImplications(e.target.value)}
              placeholder={t('scenarios.form.implications')}
              aria-label={t('scenarios.form.implications')}
              rows={2}
              className="w-full px-3 py-2 border border-slate-300 rounded text-sm"
            />
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="block text-xs font-medium text-slate-600 mb-1">
                  {t('scenarios.form.horizon')}
                </span>
                <select
                  value={horizon}
                  onChange={(e) => setHorizon(e.target.value as ScenarioHorizon)}
                  className="w-full px-3 py-2 border border-slate-300 rounded text-sm bg-white"
                >
                  <option value="hours">{t('scenarios.horizon.hours')}</option>
                  <option value="two_days">{t('scenarios.horizon.two_days')}</option>
                  <option value="two_weeks">{t('scenarios.horizon.two_weeks')}</option>
                  <option value="custom">{t('scenarios.horizon.custom')}</option>
                </select>
              </label>
              <label className="block">
                <span className="block text-xs font-medium text-slate-600 mb-1">
                  {t('scenarios.form.likelihood')}
                </span>
                <select
                  value={likelihood}
                  onChange={(e) =>
                    setLikelihood(e.target.value as 'probable' | 'possible')
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded text-sm bg-white"
                >
                  <option value="probable">{t('scenarios.likelihood.probable')}</option>
                  <option value="possible">{t('scenarios.likelihood.possible')}</option>
                </select>
              </label>
            </div>
            {horizon === 'custom' && (
              <input
                type="text"
                value={customHorizon}
                onChange={(e) => setCustomHorizon(e.target.value)}
                placeholder={t('scenarios.form.customHorizon')}
                aria-label={t('scenarios.form.customHorizon')}
                className="w-full px-3 py-2 border border-slate-300 rounded text-sm"
              />
            )}
            <label className="block">
              <span className="block text-xs font-medium text-slate-600 mb-1">
                {t('scenarios.form.contingencyPlan')}
              </span>
              <textarea
                value={contingencyPlan}
                onChange={(e) => setContingencyPlan(e.target.value)}
                rows={3}
                className="w-full px-3 py-2 border border-slate-300 rounded text-sm"
              />
            </label>
            <label className="block">
              <span className="block text-xs font-medium text-slate-600 mb-1">
                {t('scenarios.form.taskLink')}
              </span>
              <select
                value={taskId}
                onChange={(e) => setTaskId(e.target.value)}
                className="w-full px-2 py-2 border border-slate-300 rounded text-sm"
              >
                <option value="">{t('scenarios.form.noTask')}</option>
                {tasks
                  .filter((v) => !v.retracted && v.current)
                  .map((v) => (
                    <option key={v.entityId} value={v.entityId}>
                      {taskTitles.get(v.entityId)}
                    </option>
                  ))}
              </select>
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDialog(null)}
                className="px-3 py-1.5 text-sm border border-slate-300 rounded hover:bg-slate-50"
              >
                {t('scenarios.form.cancel')}
              </button>
              <button
                type="submit"
                disabled={submitting || !title.trim()}
                className="px-4 py-1.5 text-sm bg-indigo-600 text-white rounded hover:bg-indigo-700 disabled:opacity-50"
              >
                {submitting ? t('scenarios.form.saving') : t('scenarios.form.save')}
              </button>
            </div>
          </form>
        </Dialog>
      )}

      {/* Retract dialog */}
      {retractFor && (
        <Dialog title={t('scenarios.retract.title')} onClose={() => setRetractFor(null)}>
          <div className="space-y-3">
            <p className="text-sm text-slate-600">{t('scenarios.retract.hint')}</p>
            <input
              type="text"
              value={retractReason}
              onChange={(e) => setRetractReason(e.target.value)}
              placeholder={t('scenarios.retract.reason')}
              aria-label={t('scenarios.retract.reason')}
              className="w-full px-3 py-2 border border-slate-300 rounded text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setRetractFor(null)}
                className="px-3 py-1.5 text-sm border border-slate-300 rounded hover:bg-slate-50"
              >
                {t('scenarios.retract.cancel')}
              </button>
              <button
                onClick={() => void handleRetract(retractFor)}
                disabled={!retractReason.trim()}
                className="px-3 py-1.5 text-sm bg-red-600 text-white rounded hover:bg-red-700 disabled:opacity-50"
              >
                {t('scenarios.retract.confirm')}
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
}

function ScenarioCard({
  view,
  retractReason,
  canEdit,
  canRetract,
  onEdit,
  onRetract,
  taskTitle,
  onTaskClick,
  actions,
}: {
  view: ScenarioView;
  /** Set (string or null) when the scenario is shown as retracted. */
  retractReason?: string | null;
  actions: ReactNode;
  canEdit: boolean;
  canRetract: boolean;
  onEdit: () => void;
  onRetract: () => void;
  taskTitle: string | null;
  onTaskClick?: (taskId: string) => void;
}) {
  const { t } = useTranslation();
  const p = view.lastPut?.payload as
    | (ScenarioDraft & { conflict?: never })
    | undefined;

  return (
    <div
      className={`bg-white border border-slate-200 rounded p-2 shadow-sm ${
        retractReason !== undefined ? `opacity-70 ${RETRACTED_TEXT}` : ''
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm font-medium text-slate-900">{p?.title ?? ''}</p>
      </div>
      {retractReason !== undefined && <RetractedNote reason={retractReason} />}
      {p?.description && (
        <p className="text-xs text-slate-600 mt-1 whitespace-pre-wrap">{p.description}</p>
      )}
      {p?.implications && (
        <p className="text-xs text-slate-700 mt-1 whitespace-pre-wrap">
          <span className="font-medium">{t('scenarios.form.implications')}:</span>{' '}
          {p.implications}
        </p>
      )}
      {p?.contingencyPlan && (
        <p className="text-xs text-emerald-700 mt-1 whitespace-pre-wrap">
          <span className="font-medium">{t('scenarios.form.contingencyPlan')}:</span>{' '}
          {p.contingencyPlan}
        </p>
      )}
      <div className="mt-1 flex items-center gap-2 text-xs text-slate-500 flex-wrap">
        {p?.taskId && (
          <span>
            {t('scenarios.linkedTask')}:{' '}
            <button
              type="button"
              onClick={() => onTaskClick?.(p.taskId!)}
              className="text-indigo-600 underline"
            >
              {taskTitle ?? p.taskId}
            </button>
          </span>
        )}
        {actions}
      </div>
      <div className="mt-2 flex gap-1">
        {canEdit && (
          <button
            onClick={onEdit}
            className="px-2 py-0.5 text-xs border border-slate-300 rounded hover:bg-slate-50"
          >
            {t('scenarios.edit')}
          </button>
        )}
        {canRetract && (
          <button
            onClick={onRetract}
            className="px-2 py-0.5 text-xs border border-red-200 text-red-600 rounded hover:bg-red-50"
          >
            {t('history.retract')}
          </button>
        )}
      </div>
    </div>
  );
}

/** First non-empty customHorizon text among scenarios of that horizon. */
function customHorizonLabel(
  scenarios: ScenarioView[],
  horizon: ScenarioHorizon,
): string {
  for (const s of scenarios) {
    if (s.retracted) continue;
    const p = s.lastPut?.payload as
      | { horizon?: ScenarioHorizon; customHorizon?: string }
      | undefined;
    if (p?.horizon === horizon && p.customHorizon) return p.customHorizon;
  }
  return '';
}
