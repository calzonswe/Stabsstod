// Tasks — plan.md §5 / M22
//
// "Samordning" tab: tasks / staff work plan (plan.md §3: Samordning =
// tasks, resources, shifts).
//
// - Kanban board with one column per status; moving a card = new version.
// - Per-function view = the stabsarbetsplan (who does what, deadline,
//   report form).
// - Overdue highlighting (shared isTaskOverdue), subtasks (parentTaskId),
//   priority, and the colour conventions shown as legend only (meeting blue,
//   task black, deadline red).
// - Permissions (can()): chief/deputy/function_lead manage tasks; others may
//   create only 'proposed' tasks for their own function.

import { formatDateTime, fromDateTimeLocal, useDisplayTimeZone } from '../time.js';
import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useMemberNames } from '../hooks/useMemberNames.js';
import {
  isTaskOverdue,
  groupTasksByStatus,
  TASK_STATUS_ORDER,
  type Actor,
  type TaskPayload,
} from '@stabsstod/shared';
import type { LocalStore } from '../localStore.js';
import { useTasks, type TaskDraft, type TaskView } from '../hooks/useTasks.js';
import { EntityActions } from '../components/EntityActions.js';
import { ErrorNotice } from '../components/ErrorNotice.js';
import { resolvePermissions } from '../entityPermissions.js';
import {
  canCreate,
  canEditEntity,
  canRetractEntity,
  defaultFunctionIdFor,
  writableFunctionIds,
  writeBlockReason,
} from '../writeContext.js';
import { WriteHint } from '../components/WriteControls.js';
import { withRetractions } from '../conflictVisibility.js';
import {
  RetractDialog,
  RetractedNote,
  RETRACTED_TEXT,
  ShowRetractedToggle,
  useShowRetracted,
} from '../components/Retracted.js';

export interface TasksProps {
  store: LocalStore | null;
  incidentId: string;
  authorId: string;
  actor: Actor | null;
  functions: { id: string; name: string }[];
  /** Incident status: a closed incident is read-only (plan.md §7 / M36). */
  incidentStatus?: string;
}

const PRIORITY_STYLES: Record<TaskDraft['priority'], string> = {
  low: 'text-slate-400 border-slate-300',
  normal: 'text-slate-600 border-slate-300',
  high: 'text-orange-600 border-orange-300',
  critical: 'text-red-600 border-red-300',
};

export default function Tasks({
  store,
  incidentId,
  authorId,
  actor,
  functions,
  incidentStatus,
}: TasksProps) {
  const { t } = useTranslation();
  const { tasks, loading, error, createTask, moveTask, retractTask, refresh } = useTasks(
    store,
    incidentId,
    authorId,
  );

  const [functionFilter, setFunctionFilter] = useState<string>('all');
  const [showForm, setShowForm] = useState(false);

  const fieldLabels = useMemo(
    () => ({
      title: t('tasks.plan.task'),
      description: t('tasks.form.description'),
      assigneeFunctionId: t('tasks.form.assigneeFunction'),
      assigneeUserId: t('tasks.field.assignee'),
      due: t('tasks.form.dueDate'),
      priority: t('tasks.form.priority'),
      status: t('tasks.form.status'),
      reportForm: t('tasks.form.reportForm'),
      parentTaskId: t('tasks.field.parent'),
    }),
    [t],
  );
  const renderActions = (view: TaskView) => (
    <EntityActions
      entity={view}
      fieldLabels={fieldLabels}
      {...resolvePermissions(actor, view, { incidentStatus })}
      store={store}
      actorUserId={authorId}
    />
  );

  // D5 (§5.2): retracted tasks are shown struck through with the reason
  // unless toggled off; a conflicted retraction always stays visible (B9).
  const [showRetracted, setShowRetracted] = useShowRetracted();
  const [retractFor, setRetractFor] = useState<string | null>(null);
  const shownTasks = useMemo(
    () =>
      withRetractions(tasks, (id) => tasks.find((x) => x.entityId === id), showRetracted).filter(
        (v) => v.current,
      ),
    [tasks, showRetracted],
  );
  const activeTasks = useMemo(() => shownTasks.filter((v) => !v.retracted), [shownTasks]);
  const retractableTask = (view: TaskView & { retracted: boolean }) =>
    !view.retracted && canRetractEntity(actor, 'task', view, incidentStatus);
  const retractReasons = useMemo(
    () => new Map(shownTasks.map((v) => [v.entityId, v.retracted ? v.retractReason : undefined])),
    [shownTasks],
  );

  const visible = useMemo(
    () =>
      shownTasks.filter(
        (v) =>
          functionFilter === 'all' ||
          (v.current?.payload as TaskPayload | undefined)
            ?.assigneeFunctionId === functionFilter,
      ),
    [shownTasks, functionFilter],
  );

  // New tasks (plan.md §7): the record's functionId is the writer's own
  // function (chief/deputy: whole incident); the assignee is in the payload.
  // Chief/deputy/function_lead may assign any function with any status;
  // others any status for their own function, 'proposed' for another. All
  // decided with canPushRecord via canCreate — never by role here (B11).
  const recordFunctionFor = (assignee: string, status: string): string | null => {
    const options = writableFunctionIds(
      actor,
      'task',
      { status, assigneeFunctionId: assignee },
      incidentStatus,
    );
    const preferred = defaultFunctionIdFor(actor, 'task');
    if (options.includes(assignee)) return assignee;
    if (options.includes(preferred)) return preferred;
    return options[0] ?? null;
  };
  const statusesFor = (assignee: string): TaskDraft['status'][] =>
    TASK_STATUS_ORDER.filter((status) =>
      canCreate(
        actor,
        {
          entityType: 'task',
          functionId: recordFunctionFor(assignee, status),
          payload: { status, assigneeFunctionId: assignee },
          kind: 'put',
        },
        incidentStatus,
      ),
    ) as TaskDraft['status'][];
  const assignable = functions.filter((f) => statusesFor(f.id).length > 0);
  const formFunctionId =
    (functionFilter !== 'all' && assignable.some((f) => f.id === functionFilter)
      ? functionFilter
      : (assignable.find((f) => actor?.functionIds.includes(f.id)) ?? assignable[0])?.id) ?? '';
  const canCreateTask = assignable.length > 0;
  const blockReason = canCreateTask
    ? null
    : writeBlockReason(actor, 'task', incidentStatus, { status: 'proposed' });

  if (loading) {
    return <div className="text-center py-10">{t('tasks.loading')}</div>;
  }

  const byEntity = new Map(activeTasks.map((v) => [v.entityId, v]));

  return (
    <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
      {error && <ErrorNotice message={error} onRetry={() => void refresh()} />}
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-slate-900">{t('tasks.title')}</h2>
        <div className="flex gap-2">
          <select
            value={functionFilter}
            onChange={(e) => setFunctionFilter(e.target.value)}
            aria-label={t('tasks.filter.allFunctions')}
            className="px-2 py-1.5 text-sm border border-slate-300 rounded"
          >
            <option value="all">{t('tasks.filter.allFunctions')}</option>
            {functions.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
          <button
            onClick={() => setShowForm((v) => !v)}
            disabled={!canCreateTask}
            className="px-3 py-1.5 text-sm border border-slate-300 rounded hover:bg-slate-50 disabled:opacity-50"
          >
            {showForm ? t('tasks.cancel') : t('tasks.newTask')}
          </button>
        </div>
      </div>
      <WriteHint reason={blockReason} />
      <ShowRetractedToggle value={showRetracted} onChange={setShowRetracted} />

      {/* Colour conventions — shown as legend only (plan.md §10 M22). */}
      <div className="text-xs text-slate-500">{t('tasks.legend')}</div>

      {showForm && canCreateTask && (
        <TaskForm
          functions={assignable}
          defaultFunctionId={formFunctionId}
          tasks={activeTasks}
          statusesFor={statusesFor}
          onCreate={(draft) =>
            createTask(draft, recordFunctionFor(draft.assigneeFunctionId, draft.status))
          }
          onDone={() => setShowForm(false)}
        />
      )}

      {visible.length === 0 ? (
        <div className="text-slate-500 text-sm">{t('tasks.empty')}</div>
      ) : functionFilter === 'all' ? (
        <KanbanBoard
          tasks={visible}
          actor={actor}
          incidentStatus={incidentStatus}
          functions={functions}
          onMove={moveTask}
          renderActions={renderActions}
          retractReasons={retractReasons}
          canRetract={retractableTask}
          onRetract={setRetractFor}
        />
      ) : (
        <Stabsarbetsplan
          tasks={visible}
          functions={functions}
          byEntity={byEntity}
          renderActions={renderActions}
          retractReasons={retractReasons}
        />
      )}
      {retractFor && (
        <RetractDialog
          onConfirm={(reason) => retractTask(retractFor, reason)}
          onClose={() => setRetractFor(null)}
        />
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------

function TaskCard({
  task,
  functions,
  actor,
  incidentStatus,
  parentTitle,
  onMove,
  actions,
  retractReason,
  canRetract,
  onRetract,
}: {
  task: TaskView;
  actions: ReactNode;
  /** Set (string or null) when the task is shown as retracted (D5). */
  retractReason?: string | null;
  canRetract: boolean;
  onRetract: () => void;
  functions: { id: string; name: string }[];
  actor: Actor | null;
  incidentStatus?: string;
  parentTitle: string | null;
  onMove: (entityId: string, status: TaskDraft['status']) => Promise<void>;
}) {
  const { t, i18n } = useTranslation();
  const { functionName: metaFunctionName, userName } = useMemberNames();
  const functionName = (id: string) =>
    functions.find((f) => f.id === id)?.name ?? metaFunctionName(id);
  const lang = i18n.language === 'en' ? 'en' : 'sv';
  const tz = useDisplayTimeZone();
  const payload = task.current?.payload as TaskPayload;
  const retracted = retractReason !== undefined;
  const overdue = !retracted && isTaskOverdue(payload, new Date());
  const movableTo = TASK_STATUS_ORDER.filter(
    (s) =>
      !retracted &&
      s !== payload.status &&
      canEditEntity(actor, 'task', task, { ...payload, status: s }, incidentStatus),
  );

  return (
    <div
      className={`border rounded p-2 space-y-1 text-sm ${
        overdue ? 'border-red-400 bg-red-50' : 'border-slate-200'
      } ${retracted ? `opacity-70 ${RETRACTED_TEXT}` : ''}`}
    >
      <div className="flex items-start justify-between gap-2">
        <span className={`text-slate-900 font-medium ${overdue ? 'text-red-700' : ''}`}>
          {parentTitle ? `↳ ${parentTitle} · ` : ''}
          {payload.title}
        </span>
        <span
          className={`px-1.5 py-0.5 text-xs rounded border ${PRIORITY_STYLES[payload.priority]}`}
        >
          {t(`tasks.form.priority.${payload.priority}`)}
        </span>
      </div>
      <div className="text-xs text-slate-500">
        {functionName(payload.assigneeFunctionId)}
        {payload.assigneeUserId ? ` · ${userName(payload.assigneeUserId)}` : ''}
      </div>
      {retracted && <RetractedNote reason={retractReason ?? null} />}
      <div className="flex flex-wrap items-center gap-1">
        {actions}
        {canRetract && (
          <button
            onClick={onRetract}
            className="px-2 py-0.5 text-xs border border-red-200 text-red-600 rounded hover:bg-red-50"
          >
            {t('history.retract')}
          </button>
        )}
      </div>
      {payload.due && (
        <div className={`text-xs ${overdue ? 'text-red-700 font-medium' : 'text-red-600'}`}>
          {t('tasks.due')}: {formatDateTime(payload.due, lang, tz)}
          {overdue && <span className="ml-1">({t('tasks.overdue')})</span>}
        </div>
      )}
      {actor && !retracted && (
        <select
          value={payload.status}
          onChange={(e) =>
            void onMove(task.entityId, e.target.value as TaskDraft['status'])
          }
          // Moving a task writes a version (the task's functionId) with the
          // target status. Each target status is checked against the server
          // rule (B11); the select is disabled when no move is allowed.
          disabled={movableTo.length === 0}
          className="w-full px-1 py-1 text-xs border border-slate-300 rounded disabled:opacity-50"
        >
          {TASK_STATUS_ORDER.map((s) => (
            <option key={s} value={s} disabled={s !== payload.status && !movableTo.includes(s)}>
              {t(`tasks.kanban.${s}`)}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

function KanbanBoard({
  tasks,
  actor,
  incidentStatus,
  functions,
  onMove,
  renderActions,
  retractReasons,
  canRetract,
  onRetract,
}: {
  tasks: TaskView[];
  actor: Actor | null;
  incidentStatus?: string;
  functions: { id: string; name: string }[];
  onMove: (entityId: string, status: TaskDraft['status']) => Promise<void>;
  renderActions: (view: TaskView) => ReactNode;
  retractReasons: Map<string, string | null | undefined>;
  canRetract: (view: TaskView) => boolean;
  onRetract: (entityId: string) => void;
}) {
  const { t } = useTranslation();
  const payloads = tasks.map(
    (v) => ({ view: v, payload: v.current?.payload as TaskPayload }),
  );
  const groups = groupTasksByStatus(
    payloads.map((p) => ({ status: p.payload.status })),
  );
  const byEntity = new Map(tasks.map((v) => [v.entityId, v]));

  return (
    <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2">
      {TASK_STATUS_ORDER.map((status) => (
        <div key={status} className="border border-slate-200 rounded p-2 space-y-2">
          <div className="text-xs font-semibold text-slate-600 uppercase">
            {t(`tasks.kanban.${status}`)} ({groups[status].length})
          </div>
          {groups[status].length === 0 ? (
            <div className="text-[10px] text-slate-400 italic">
              {t('tasks.kanbanEmpty')}
            </div>
          ) : (
            payloads
              .filter((p) => p.payload.status === status)
              .map(({ view, payload }) => (
                <TaskCard
                  key={view.entityId}
                  task={view}
                  functions={functions}
                  actor={actor}
                  incidentStatus={incidentStatus}
                  parentTitle={
                    payload.parentTaskId
                      ? ((byEntity.get(payload.parentTaskId)?.current?.payload as TaskPayload | undefined)?.title ?? null)
                      : null
                  }
                  onMove={onMove}
                  actions={renderActions(view)}
                  retractReason={retractReasons.get(view.entityId)}
                  canRetract={canRetract(view)}
                  onRetract={() => onRetract(view.entityId)}
                />
              ))
          )}
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------

function Stabsarbetsplan({
  tasks,
  functions,
  byEntity,
  renderActions,
  retractReasons,
}: {
  tasks: TaskView[];
  functions: { id: string; name: string }[];
  byEntity: Map<string, TaskView>;
  renderActions: (view: TaskView) => ReactNode;
  retractReasons: Map<string, string | null | undefined>;
}) {
  const { t, i18n } = useTranslation();
  const { functionName: metaFunctionName, userName } = useMemberNames();
  const functionName = (id: string) =>
    functions.find((f) => f.id === id)?.name ?? metaFunctionName(id);
  const lang = i18n.language === 'en' ? 'en' : 'sv';
  const tz = useDisplayTimeZone();

  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold text-slate-700">
        {t('tasks.stabsarbetsplan')}
      </h3>
      <table className="w-full text-left border-collapse text-sm">
        <thead>
          <tr className="text-xs text-slate-500 uppercase border-b border-slate-200">
            <th scope="col" className="py-1 pr-2">{t('tasks.plan.task')}</th>
            <th scope="col" className="py-1 pr-2">{t('tasks.plan.assignee')}</th>
            <th scope="col" className="py-1 pr-2">{t('tasks.form.priority')}</th>
            <th scope="col" className="py-1 pr-2">{t('tasks.plan.deadline')}</th>
            <th scope="col" className="py-1">{t('tasks.plan.reportForm')}</th>
          </tr>
        </thead>
        <tbody>
          {tasks.map((v) => {
            const p = v.current?.payload as TaskPayload;
            const reason = retractReasons.get(v.entityId);
            const retracted = reason !== undefined;
            const overdue = !retracted && isTaskOverdue(p, new Date());
            const isSub = !!p.parentTaskId && byEntity.has(p.parentTaskId);
            return (
              <tr
                key={v.entityId}
                className={`border-b border-slate-100 ${overdue ? 'bg-red-50' : ''} ${
                  retracted ? `opacity-70 ${RETRACTED_TEXT}` : ''
                }`}
              >
                <td className="py-1 pr-2">
                  <span className={isSub ? 'pl-4 text-slate-500' : ''}>
                    {isSub ? '↳ ' : ''}
                    {p.title}
                  </span>{' '}
                  {retracted && <RetractedNote reason={reason ?? null} />}
                  {renderActions(v)}
                </td>
                <td className="py-1 pr-2 text-slate-600">
                  {functionName(p.assigneeFunctionId)}
                  {p.assigneeUserId ? ` · ${userName(p.assigneeUserId)}` : ''}
                </td>
                <td className="py-1 pr-2 text-slate-600">
                  {t(`tasks.form.priority.${p.priority}`)}
                </td>
                <td className={`py-1 pr-2 ${overdue ? 'text-red-700 font-medium' : 'text-red-600'}`}>
                  {p.due ? (
                    <>
                      {formatDateTime(p.due, lang, tz)}
                      {overdue && <span className="ml-1">({t('tasks.overdue')})</span>}
                    </>
                  ) : (
                    '—'
                  )}
                </td>
                <td className="py-1 text-slate-600">
                  {t(`tasks.form.reportForm.${p.reportForm}`)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------------------

function TaskForm({
  functions,
  defaultFunctionId,
  tasks,
  statusesFor,
  onCreate,
  onDone,
}: {
  functions: { id: string; name: string }[];
  defaultFunctionId: string;
  tasks: TaskView[];
  /** Statuses the server accepts for a new task with this assignee. */
  statusesFor: (assigneeFunctionId: string) => TaskDraft['status'][];
  onCreate: (draft: TaskDraft) => Promise<void>;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const { members } = useMemberNames();
  const tz = useDisplayTimeZone();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [assigneeFunctionId, setAssigneeFunctionId] = useState(defaultFunctionId);
  // Observers cannot act; prefer members of the chosen function.
  const actors = members.filter((m) => m.role !== 'observer');
  const candidates = assigneeFunctionId
    ? actors.filter((m) => m.functionIds.includes(assigneeFunctionId))
    : actors;
  const [assigneeUserId, setAssigneeUserId] = useState('');
  const [due, setDue] = useState('');
  const [priority, setPriority] = useState<TaskDraft['priority']>('normal');
  const [status, setStatus] = useState<TaskDraft['status']>('proposed');
  // Only statuses the server accepts for the chosen assignee; fall back to
  // the first allowed one ('proposed' when that is all) if the pick is not.
  const allowedStatuses = statusesFor(assigneeFunctionId);
  const effectiveStatus = allowedStatuses.includes(status)
    ? status
    : (allowedStatuses[0] ?? 'proposed');
  const [reportForm, setReportForm] = useState<TaskDraft['reportForm']>('none');
  const [parentTaskId, setParentTaskId] = useState('');
  const [saving, setSaving] = useState(false);

  async function handleSave() {
    if (saving || !title.trim()) return;
    setSaving(true);
    try {
      await onCreate({
        title: title.trim(),
        description: description.trim(),
        assigneeFunctionId,
        assigneeUserId: candidates.some((m) => m.id === assigneeUserId)
          ? assigneeUserId
          : undefined,
        due: due ? fromDateTimeLocal(due, tz) : undefined,
        priority,
        status: effectiveStatus,
        reportForm,
        parentTaskId: parentTaskId || undefined,
      });
      onDone();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="border border-slate-300 rounded p-3 space-y-3">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={t('tasks.form.titlePlaceholder')}
          aria-label={t('tasks.form.titlePlaceholder')}
          className="px-3 py-2 border border-slate-300 rounded text-sm"
        />
        <input
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder={t('tasks.form.description')}
          aria-label={t('tasks.form.description')}
          className="px-3 py-2 border border-slate-300 rounded text-sm"
        />
        <select
          value={assigneeFunctionId}
          onChange={(e) => setAssigneeFunctionId(e.target.value)}
          aria-label={t('tasks.form.assigneeFunction')}
          className="px-2 py-2 border border-slate-300 rounded text-sm"
        >
          {functions.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </select>
        <select
          value={candidates.some((m) => m.id === assigneeUserId) ? assigneeUserId : ''}
          onChange={(e) => setAssigneeUserId(e.target.value)}
          aria-label={t('tasks.form.assignee')}
          className="px-3 py-2 border border-slate-300 rounded text-sm"
        >
          <option value="">
            {candidates.length === 0 ? t('tasks.form.noCandidates') : t('tasks.form.assignee')}
          </option>
          {candidates.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
        <input
          type="datetime-local"
          value={due}
          onChange={(e) => setDue(e.target.value)}
          aria-label={t('tasks.form.dueDate')}
          className="px-2 py-2 border border-slate-300 rounded text-sm"
        />
        <div className="grid grid-cols-2 gap-2">
          <select
            value={priority}
            onChange={(e) => setPriority(e.target.value as TaskDraft['priority'])}
            aria-label={t('tasks.form.priority')}
            className="px-2 py-2 border border-slate-300 rounded text-sm"
          >
            {(['low', 'normal', 'high', 'critical'] as const).map((p) => (
              <option key={p} value={p}>
                {t(`tasks.form.priority.${p}`)}
              </option>
            ))}
          </select>
          <select
            value={reportForm}
            onChange={(e) =>
              setReportForm(e.target.value as TaskDraft['reportForm'])
            }
            aria-label={t('tasks.form.reportForm')}
            className="px-2 py-2 border border-slate-300 rounded text-sm"
          >
            {(['oral', 'written', 'none'] as const).map((r) => (
              <option key={r} value={r}>
                {t(`tasks.form.reportForm.${r}`)}
              </option>
            ))}
          </select>
        </div>
      </div>
      {allowedStatuses.length > 1 && (
        <select
          value={effectiveStatus}
          onChange={(e) => setStatus(e.target.value as TaskDraft['status'])}
          aria-label={t('tasks.form.status')}
          className="w-full md:w-56 px-2 py-2 border border-slate-300 rounded text-sm"
        >
          {allowedStatuses.map((s) => (
            <option key={s} value={s}>
              {t(`tasks.kanban.${s}`)}
            </option>
          ))}
        </select>
      )}
      <select
        value={parentTaskId}
        onChange={(e) => setParentTaskId(e.target.value)}
        aria-label={t('tasks.form.parent')}
        className="w-full md:w-72 px-2 py-2 border border-slate-300 rounded text-sm"
      >
        <option value="">
          {t('tasks.form.parent')}
        </option>
        {tasks.map((v) => (
          <option key={v.entityId} value={v.entityId}>
            {(v.current?.payload as TaskPayload | undefined)?.title ?? v.entityId}
          </option>
        ))}
      </select>
      <button
        onClick={() => void handleSave()}
        disabled={saving || !title.trim() || !assigneeFunctionId}
        className="px-3 py-1.5 text-sm bg-indigo-600 text-white rounded hover:bg-indigo-700 disabled:opacity-50"
      >
        {saving ? t('tasks.form.saving') : t('tasks.form.save')}
      </button>
    </div>
  );
}
