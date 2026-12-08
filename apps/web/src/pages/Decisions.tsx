// Decisions — plan.md §5 / M21
//
// Third module of the "Inriktning" tab (plan.md §3: Inriktning = mission,
// desired vs actual direction, decision requests, decisions).
//
// Decision requests: question, background, options with pros/cons and a
// recommendation. Written by any writer of their own function (default rule
// in can()). Decisions: only the decision maker records an outcome — or the
// chief of staff with delegated mandate. Recording a decision creates a new
// version of the request (status → decided) plus a new decision record.
// List has status filters; links to the log and to tasks/staff work plan.

import { formatDateTime, useDisplayTimeZone } from '../time.js';
import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { Actor } from '@stabsstod/shared';
import type { LocalStore } from '../localStore.js';
import {
  useDecisions,
  requestStatus,
  type DecisionDraft,
  type DecisionRequestDraft,
  type DecisionRequestStatus,
  type VersionedListEntry,
} from '../hooks/useDecisions.js';
import { EntityActions } from '../components/EntityActions.js';
import { ErrorNotice } from '../components/ErrorNotice.js';
import { resolvePermissions } from '../entityPermissions.js';
import { canCreate, canEditEntity, canRetractEntity, useWriteTarget } from '../writeContext.js';
import { FunctionPicker, WriteHint } from '../components/WriteControls.js';
import { withRetractions, type RetractionInfo } from '../conflictVisibility.js';
import {
  RetractDialog,
  RetractedNote,
  RETRACTED_TEXT,
  ShowRetractedToggle,
  useShowRetracted,
} from '../components/Retracted.js';

export interface DecisionsProps {
  store: LocalStore | null;
  incidentId: string;
  authorId: string;
  actor: Actor | null;
  onNavigate?: (tab: 'log' | 'staff') => void;
  /** Incident status: a closed incident is read-only (plan.md §7 / M36). */
  incidentStatus?: string;
  /** Incident functions (names for the function picker). */
  functions?: { id: string; name: string }[];
}

type Filter = 'all' | DecisionRequestStatus;

function mandateFor(role: Actor['role']): 'decision_maker' | 'delegated_chief' | null {
  if (role === 'decision_maker') return 'decision_maker';
  if (role === 'chief_of_staff') return 'delegated_chief';
  return null;
}

export default function Decisions({
  store,
  incidentId,
  authorId,
  actor,
  onNavigate,
  incidentStatus,
  functions,
}: DecisionsProps) {
  const { t } = useTranslation();
  const {
    requests,
    decisions,
    decided,
    loading,
    error,
    createRequest,
    withdrawRequest,
    recordDecision,
    retractRequest,
    retractDecision,
    refresh,
  } = useDecisions(store, incidentId, authorId);
  const [showRetracted, setShowRetracted] = useShowRetracted();
  const [retractFor, setRetractFor] = useState<{ id: string; kind: 'request' | 'decision' } | null>(
    null,
  );

  const requestLabels = useMemo(
    () => ({
      question: t('decisions.field.question'),
      background: t('decisions.form.background'),
      options: t('decisions.form.options'),
      recommendation: t('decisions.form.recommendation'),
      status: t('decisions.field.status'),
    }),
    [t],
  );
  const decisionLabels = useMemo(
    () => ({
      text: t('decisions.decision.form.text'),
      rationale: t('decisions.decision.form.rationale'),
      decidedAt: t('decisions.field.decidedAt'),
      decidedByUserId: t('decisions.field.decidedBy'),
      mandate: t('decisions.field.mandate'),
      requestId: t('decisions.field.requestId'),
    }),
    [t],
  );
  const renderActions = (entry: VersionedListEntry, kind: 'request' | 'decision') => (
    <EntityActions
      entity={entry}
      fieldLabels={kind === 'request' ? requestLabels : decisionLabels}
      {...resolvePermissions(actor, entry, { incidentStatus })}
      store={store}
      actorUserId={authorId}
    />
  );

  const [filter, setFilter] = useState<Filter>('all');
  const [showForm, setShowForm] = useState(false);

  // decision_request: any writer for own function (plan.md §7). B11: the
  // record's functionId is one the server accepts (picker when several).
  const target = useWriteTarget(actor, 'decision_request', incidentStatus);
  const canWriteRequest = target.canWrite;

  const mandate = actor ? mandateFor(actor.role) : null;

  if (loading) {
    return <div className="text-center py-10">{t('decisions.loading')}</div>;
  }

  // D5 (§5.2): retracted requests/decisions are shown struck through with
  // the reason (under "all") unless toggled off; a conflicted retraction
  // always stays visible (B9).
  const visible = withRetractions(
    requests,
    (id) => requests.find((x) => x.entityId === id),
    showRetracted,
  ).filter((r) => {
    if (r.retracted) return filter === 'all';
    return filter === 'all' || requestStatus(r, decided) === filter;
  });
  const shownDecisions = withRetractions(
    decisions,
    (id) => decisions.find((x) => x.entityId === id),
    showRetracted,
  );

  return (
    <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
      {error && <ErrorNotice message={error} onRetry={() => void refresh()} />}
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-slate-900">{t('decisions.title')}</h2>
        <button
          onClick={() => setShowForm((v) => !v)}
          disabled={!canWriteRequest}
          className="px-3 py-1.5 text-sm border border-slate-300 rounded hover:bg-slate-50 disabled:opacity-50"
        >
          {showForm ? t('decisions.cancel') : t('decisions.newRequest')}
        </button>
      </div>
      {/* Decision makers write decisions, not requests: no hint for them. */}
      {!mandate && <WriteHint reason={target.blockReason} />}

      {/* Status filters (plan.md §10 M21: list with status filters). */}
      <div className="flex gap-1 text-sm">
        {(['all', 'open', 'decided', 'withdrawn'] as const).map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={`px-2 py-1 rounded border ${
              filter === f
                ? 'border-indigo-600 text-indigo-600 bg-indigo-50'
                : 'border-slate-300 text-slate-600 hover:bg-slate-50'
            }`}
          >
            {t(`decisions.filter.${f}`)}
          </button>
        ))}
        <span className="ml-auto self-center">
          <ShowRetractedToggle value={showRetracted} onChange={setShowRetracted} />
        </span>
      </div>

      {showForm && canWriteRequest && (
        <RequestForm
          onCreate={(draft) => createRequest(draft, target.functionId)}
          onDone={() => setShowForm(false)}
          picker={
            <FunctionPicker
              options={target.options}
              value={target.functionId}
              onChange={target.setFunctionId}
              functions={functions}
            />
          }
        />
      )}

      {visible.length === 0 ? (
        <div className="text-slate-500 text-sm">{t('decisions.empty')}</div>
      ) : (
        <ul className="space-y-3">
          {visible.map((view) => {
            const functionId = view.current?.functionId ?? null;
            // decision: decision_maker, or chief_of_staff with delegated
            // mandate (plan.md §7) — same check the server runs on push.
            const canDecide =
              !view.retracted &&
              !!mandate &&
              canCreate(
                actor,
                { entityType: 'decision', functionId, payload: { mandate }, kind: 'put' },
                incidentStatus,
              );
            const requestPayload = view.current?.payload as DecisionRequestDraft | undefined;
            // Writing a new request version (withdraw / 'decided') keeps the
            // request's functionId: only its function's members and
            // chief/deputy may (a decision maker usually may not).
            const canWithdraw =
              !view.retracted &&
              !!requestPayload &&
              canEditEntity(
                actor,
                'decision_request',
                view,
                { ...requestPayload, status: 'withdrawn' },
                incidentStatus,
              );
            const canMarkDecided =
              !!requestPayload &&
              canEditEntity(
                actor,
                'decision_request',
                view,
                { ...requestPayload, status: 'decided' },
                incidentStatus,
              );
            return (
              <RequestCard
                key={view.entityId}
                view={view}
                decisions={shownDecisions.filter(
                  (d) =>
                    (d.current?.payload as DecisionDraft | undefined)
                      ?.requestId === view.entityId,
                )}
                canRetract={(entry, kind) =>
                  !entry.retracted &&
                  canRetractEntity(
                    actor,
                    kind === 'request' ? 'decision_request' : 'decision',
                    entry,
                    incidentStatus,
                  )
                }
                onRetract={(id, kind) => setRetractFor({ id, kind })}
                status={requestStatus(view, decided)}
                canWithdraw={canWithdraw}
                canDecide={canDecide}
                mandate={mandate}
                actorUserId={actor?.userId ?? ''}
                onWithdraw={withdrawRequest}
                onDecide={(id, draft) =>
                  recordDecision(id, draft, { updateRequest: canMarkDecided })
                }
                renderActions={renderActions}
              />
            );
          })}
        </ul>
      )}
      {retractFor && (
        <RetractDialog
          onConfirm={(reason) =>
            retractFor.kind === 'request'
              ? retractRequest(retractFor.id, reason)
              : retractDecision(retractFor.id, reason)
          }
          onClose={() => setRetractFor(null)}
        />
      )}

      {/* Links to tasks and log (plan.md §10 M21). */}
      <div className="border-t border-slate-200 pt-3 flex items-center gap-3 text-sm">
        <span className="text-slate-500">{t('decisions.links.title')}:</span>
        <button onClick={() => onNavigate?.('log')} className="text-indigo-600 hover:underline">
          {t('decisions.links.log')}
        </button>
        <button
          onClick={() => onNavigate?.('staff')}
          className="text-indigo-600 hover:underline"
        >
          {t('decisions.links.tasks')}
        </button>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------

function RequestForm({
  onCreate,
  onDone,
  picker,
}: {
  onCreate: (draft: DecisionRequestDraft) => Promise<void>;
  onDone: () => void;
  /** Function picker (rendered only when the user has several choices). */
  picker?: ReactNode;
}) {
  const { t } = useTranslation();
  const [question, setQuestion] = useState('');
  const [background, setBackground] = useState('');
  const [options, setOptions] = useState<{ title: string; pros: string; cons: string }[]>([
    { title: '', pros: '', cons: '' },
  ]);
  const [recommendation, setRecommendation] = useState('');
  const [saving, setSaving] = useState(false);

  function setOption(i: number, patch: Partial<{ title: string; pros: string; cons: string }>) {
    setOptions((prev) => prev.map((o, idx) => (idx === i ? { ...o, ...patch } : o)));
  }

  async function handleSave() {
    if (saving) return;
    const parsedOptions = options
      .filter((o) => o.title.trim())
      .map((o) => ({
        title: o.title.trim(),
        pros: o.pros.split('\n').map((s) => s.trim()).filter(Boolean),
        cons: o.cons.split('\n').map((s) => s.trim()).filter(Boolean),
      }));
    if (!question.trim() || parsedOptions.length === 0) return;
    setSaving(true);
    try {
      await onCreate({
        question: question.trim(),
        background: background.trim() || undefined,
        options: parsedOptions,
        recommendation: recommendation.trim() || undefined,
        status: 'open',
      });
      onDone();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="border border-slate-300 rounded p-3 space-y-3">
      <div className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded px-3 py-2">
        {t('decisions.publicRecordReminder')}
      </div>
      {picker}
      <input
        value={question}
        onChange={(e) => setQuestion(e.target.value)}
        placeholder={t('decisions.form.questionPlaceholder')}
        aria-label={t('decisions.form.questionPlaceholder')}
        className="w-full px-3 py-2 border border-slate-300 rounded text-sm"
      />
      <textarea
        value={background}
        onChange={(e) => setBackground(e.target.value)}
        placeholder={t('decisions.form.background')}
        aria-label={t('decisions.form.background')}
        rows={2}
        className="w-full px-3 py-2 border border-slate-300 rounded text-sm"
      />
      <div className="space-y-3">
        {options.map((o, i) => (
          <div key={i} className="border border-slate-200 rounded p-2 space-y-2">
            <div className="flex items-center gap-2">
              <input
                value={o.title}
                onChange={(e) => setOption(i, { title: e.target.value })}
                placeholder={`${t('decisions.form.options')} ${i + 1} — ${t('decisions.form.option.title')}`}
                aria-label={`${t('decisions.form.options')} ${i + 1} — ${t('decisions.form.option.title')}`}
                className="flex-1 px-2 py-1 border border-slate-300 rounded text-sm"
              />
              {options.length > 1 && (
                <button
                  onClick={() =>
                    setOptions((prev) => prev.filter((_, idx) => idx !== i))
                  }
                  className="text-xs text-red-600 hover:underline"
                >
                  {t('decisions.form.removeOption')}
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <textarea
                value={o.pros}
                onChange={(e) => setOption(i, { pros: e.target.value })}
                placeholder={t('decisions.form.option.pros')}
                aria-label={t('decisions.form.option.pros')}
                rows={2}
                className="px-2 py-1 border border-slate-300 rounded text-sm"
              />
              <textarea
                value={o.cons}
                onChange={(e) => setOption(i, { cons: e.target.value })}
                placeholder={t('decisions.form.option.cons')}
                aria-label={t('decisions.form.option.cons')}
                rows={2}
                className="px-2 py-1 border border-slate-300 rounded text-sm"
              />
            </div>
          </div>
        ))}
        <button
          onClick={() => setOptions((prev) => [...prev, { title: '', pros: '', cons: '' }])}
          className="text-sm text-indigo-600 hover:underline"
        >
          {t('decisions.form.addOption')}
        </button>
      </div>
      <input
        value={recommendation}
        onChange={(e) => setRecommendation(e.target.value)}
        placeholder={t('decisions.form.recommendation')}
        aria-label={t('decisions.form.recommendation')}
        className="w-full px-3 py-2 border border-slate-300 rounded text-sm"
      />
      <div>
        <button
          onClick={() => void handleSave()}
          disabled={saving || !question.trim()}
          className="px-3 py-1.5 text-sm bg-indigo-600 text-white rounded hover:bg-indigo-700 disabled:opacity-50"
        >
          {saving ? t('decisions.form.saving') : t('decisions.form.save')}
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

const STATUS_STYLES: Record<DecisionRequestStatus, string> = {
  open: 'bg-amber-50 text-amber-700 border-amber-200',
  decided: 'bg-green-50 text-green-700 border-green-200',
  withdrawn: 'bg-slate-100 text-slate-500 border-slate-200',
};

function RequestCard({
  view,
  decisions,
  status,
  canWithdraw,
  canDecide,
  mandate,
  actorUserId,
  onWithdraw,
  onDecide,
  renderActions,
  canRetract,
  onRetract,
}: {
  view: VersionedListEntry & RetractionInfo;
  renderActions: (entry: VersionedListEntry, kind: 'request' | 'decision') => ReactNode;
  decisions: (VersionedListEntry & RetractionInfo)[];
  canRetract: (entry: VersionedListEntry, kind: 'request' | 'decision') => boolean;
  onRetract: (entityId: string, kind: 'request' | 'decision') => void;
  status: DecisionRequestStatus;
  canWithdraw: boolean;
  canDecide: boolean;
  mandate: 'decision_maker' | 'delegated_chief' | null;
  actorUserId: string;
  onWithdraw: (entityId: string) => Promise<void>;
  onDecide: (requestEntityId: string, draft: DecisionDraft) => Promise<void>;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'en' ? 'en' : 'sv';
  const tz = useDisplayTimeZone();
  const [showDecisionForm, setShowDecisionForm] = useState(false);
  const [text, setText] = useState('');
  const [rationale, setRationale] = useState('');
  const [saving, setSaving] = useState(false);

  const payload = (view.current?.payload ??
    (view.lastPut?.payload as Record<string, unknown> | undefined)) as
    | DecisionRequestDraft
    | undefined;

  async function handleSaveDecision() {
    if (saving || !mandate || !text.trim()) return;
    setSaving(true);
    try {
      await onDecide(view.entityId, {
        requestId: view.entityId,
        text: text.trim(),
        rationale: rationale.trim() || undefined,
        decidedByUserId: actorUserId,
        decidedAt: new Date().toISOString(),
        mandate,
      });
      setShowDecisionForm(false);
      setText('');
      setRationale('');
    } finally {
      setSaving(false);
    }
  }

  return (
    <li
      className={`border border-slate-200 rounded p-3 space-y-2 text-sm ${
        view.retracted ? 'opacity-70' : ''
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className={`text-slate-900 font-medium ${view.retracted ? RETRACTED_TEXT : ''}`}>
          {payload?.question}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {renderActions(view, 'request')}
          {canRetract(view, 'request') && <RetractButton onClick={() => onRetract(view.entityId, 'request')} />}
          {!view.retracted && (
            <span
              className={`px-2 py-0.5 text-xs rounded border ${STATUS_STYLES[status]}`}
            >
              {t(`decisions.status.${status}`)}
            </span>
          )}
        </div>
      </div>
      {view.retracted && <RetractedNote reason={view.retractReason} />}
      {payload?.background && <div className="text-slate-600">{payload.background}</div>}
      {payload?.options && (
        <ul className="space-y-2">
          {payload.options.map((o, i) => (
            <li key={i} className="border border-slate-100 rounded p-2">
              <div className="font-medium text-slate-800">{o.title}</div>
              {o.pros.length > 0 && (
                <ul className="list-disc list-inside text-slate-600">
                  {o.pros.map((p, j) => (
                    <li key={j}>{p}</li>
                  ))}
                </ul>
              )}
              {o.cons.length > 0 && (
                <ul className="list-disc list-inside text-slate-600">
                  {o.cons.map((c, j) => (
                    <li key={j}>{c}</li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
      {payload?.recommendation && (
        <div>
          <span className="font-medium text-slate-700">
            {t('decisions.form.recommendation')}:
          </span>{' '}
          {payload.recommendation}
        </div>
      )}
      {decisions.map((d) => {
        const dp = d.current?.payload as DecisionDraft | undefined;
        return (
          <div
            key={d.entityId}
            className={`border border-green-200 bg-green-50 rounded p-2 text-green-900 ${
              d.retracted ? 'opacity-70' : ''
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className={`font-medium ${d.retracted ? RETRACTED_TEXT : ''}`}>{dp?.text}</div>
              <div className="flex items-center gap-1 shrink-0">
                {renderActions(d, 'decision')}
                {canRetract(d, 'decision') && (
                  <RetractButton onClick={() => onRetract(d.entityId, 'decision')} />
                )}
              </div>
            </div>
            {d.retracted && <RetractedNote reason={d.retractReason} />}
            {dp?.rationale && <div className="text-sm">{dp.rationale}</div>}
            {dp?.decidedAt && (
              <div className="text-xs text-green-700">
                {t(`decisions.decision.mandate.${dp.mandate}`)} ·{' '}
                {formatDateTime(dp.decidedAt, lang, tz)}
              </div>
            )}
          </div>
        );
      })}
      {status === 'open' && !view.retracted && (
        <div className="flex gap-2 pt-1">
          {canDecide && (
            <button
              onClick={() => setShowDecisionForm((v) => !v)}
              className="px-3 py-1.5 text-sm bg-green-600 text-white rounded hover:bg-green-700"
            >
              {t('decisions.decide')}
            </button>
          )}
          {canWithdraw && (
            <button
              onClick={() => void onWithdraw(view.entityId)}
              className="px-3 py-1.5 text-sm border border-slate-300 rounded hover:bg-slate-50"
            >
              {t('decisions.withdraw')}
            </button>
          )}
        </div>
      )}
      {showDecisionForm && canDecide && (
        <div className="border border-slate-300 rounded p-2 space-y-2">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={t('decisions.decision.form.text')}
            aria-label={t('decisions.decision.form.text')}
            rows={2}
            className="w-full px-2 py-1 border border-slate-300 rounded text-sm"
          />
          <textarea
            value={rationale}
            onChange={(e) => setRationale(e.target.value)}
            placeholder={t('decisions.decision.form.rationale')}
            aria-label={t('decisions.decision.form.rationale')}
            rows={2}
            className="w-full px-2 py-1 border border-slate-300 rounded text-sm"
          />
          <button
            onClick={() => void handleSaveDecision()}
            disabled={saving || !text.trim()}
            className="px-3 py-1.5 text-sm bg-indigo-600 text-white rounded hover:bg-indigo-700 disabled:opacity-50"
          >
            {t('decisions.decision.form.save')}
          </button>
        </div>
      )}
    </li>
  );
}

function RetractButton({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation();
  return (
    <button
      onClick={onClick}
      className="px-2 py-0.5 text-xs border border-red-200 text-red-600 rounded hover:bg-red-50"
    >
      {t('history.retract')}
    </button>
  );
}
