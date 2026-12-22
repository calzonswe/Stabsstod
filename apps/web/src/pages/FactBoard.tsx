// FactBoard — plan.md §5 / M17
//
// Board with three columns: Vet (verified) / Antar (assumption) / Vet ej
// (information need). Refuted items are shown struck through in their
// original column. Status transitions create a new version (history kept).
// Filters: owner (author) and function.

import { formatDateTime, useDisplayTimeZone } from '../time.js';
import { useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useMemberNames } from '../hooks/useMemberNames.js';
import { hlcParse, type Actor } from '@stabsstod/shared';
import type { LocalStore } from '../localStore.js';
import {
  useFactItems,
  type FactItemView,
  type FactStatus,
} from '../hooks/useFactItems.js';
import { Dialog } from '../components/Dialog.js';
import { EntityActions } from '../components/EntityActions.js';
import { ErrorNotice } from '../components/ErrorNotice.js';
import { resolvePermissions } from '../entityPermissions.js';
import { canEditEntity, canRetractEntity, useWriteTarget } from '../writeContext.js';
import { FunctionPicker, WriteHint } from '../components/WriteControls.js';
import { RetractedNote, RETRACTED_TEXT, ShowRetractedToggle, useShowRetracted } from '../components/Retracted.js';
import { retractReasonOf } from '../conflictVisibility.js';
import { shortTitle, useLinkTargets } from '../linkTargets.js';

const LOG_ENTRY = ['log_entry'] as const;

export interface FactBoardProps {
  store: LocalStore | null;
  incidentId: string;
  authorId: string;
  /** Incident membership of the signed-in user; gates conflict resolution. */
  actor?: Actor | null;
  /** Incident status: a closed incident is read-only (plan.md §7 / M36). */
  incidentStatus?: string;
  /** Incident functions (names for the function picker). */
  functions?: { id: string; name: string }[];
}

const COLUMNS: { status: FactStatus; titleKey: string; accent: string }[] = [
  { status: 'verified', titleKey: 'facts.column.verified', accent: 'border-green-300' },
  { status: 'assumption', titleKey: 'facts.column.assumption', accent: 'border-amber-300' },
  { status: 'info_need', titleKey: 'facts.column.infoNeed', accent: 'border-sky-300' },
];

export default function FactBoard({
  store,
  incidentId,
  authorId,
  actor = null,
  incidentStatus,
  functions: incidentFunctions,
}: FactBoardProps) {
  const { t } = useTranslation();
  const { userName, functionName: metaFunctionName } = useMemberNames();
  const functionName = (id: string) =>
    incidentFunctions?.find((f) => f.id === id)?.name ?? metaFunctionName(id);
  const target = useWriteTarget(actor, 'fact_item', incidentStatus);
  const { facts, loading, error, createFact, changeStatus, retractFact, refresh } =
    useFactItems(store, incidentId, authorId);
  const fieldLabels = useMemo(
    () => ({
      text: t('facts.field.text'),
      status: t('facts.form.status'),
      source: t('facts.form.source'),
      logEntryId: t('facts.form.logLink'),
    }),
    [t],
  );

  const logEntries = useLinkTargets(store, incidentId, LOG_ENTRY);

  const [showForm, setShowForm] = useState(false);
  const [text, setText] = useState('');
  const [status, setStatus] = useState<FactStatus>('assumption');
  const [source, setSource] = useState('');
  const [logEntryId, setLogEntryId] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [ownerFilter, setOwnerFilter] = useState('');
  const [functionFilter, setFunctionFilter] = useState('');
  const [retractFor, setRetractFor] = useState<string | null>(null);
  const [retractReason, setRetractReason] = useState('');
  const [answerFor, setAnswerFor] = useState<FactItemView | null>(null);
  const [answer, setAnswer] = useState('');

  const owners = useMemo(
    () => Array.from(new Set(facts.map((f) => f.lastPut?.authorId ?? ''))).filter(Boolean),
    [facts],
  );
  const functions = useMemo(
    () =>
      Array.from(new Set(facts.map((f) => f.lastPut?.functionId ?? ''))).filter(Boolean),
    [facts],
  );

  const [showRetracted, setShowRetracted] = useShowRetracted();

  const visible = useMemo(
    () =>
      facts.filter((f) => {
        // Retracted items are shown struck through unless toggled off; a
        // conflicted retraction always stays reachable (B9).
        if (f.retracted && !f.conflict && !showRetracted) return false;
        if (ownerFilter && f.lastPut?.authorId !== ownerFilter) return false;
        if (functionFilter && f.lastPut?.functionId !== functionFilter) return false;
        return true;
      }),
    [facts, ownerFilter, functionFilter, showRetracted],
  );

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!text.trim() || submitting) return;
    setSubmitting(true);
    try {
      await createFact(
        {
          text: text.trim(),
          status,
          source: source.trim() || undefined,
          logEntryId: logEntryId.trim() || undefined,
        },
        target.functionId,
      );
      setText('');
      setSource('');
      setLogEntryId('');
      setShowForm(false);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRetract(entityId: string) {
    if (!retractReason.trim()) return;
    await retractFact(entityId, retractReason.trim());
    setRetractFor(null);
    setRetractReason('');
  }

  if (loading) {
    return <div className="text-center py-10">{t('facts.loading')}</div>;
  }

  return (
    <div className="space-y-4">
      {error && <ErrorNotice message={error} onRetry={() => void refresh()} />}

      <div className="flex items-center justify-between gap-4">
        <h2 className="text-lg font-semibold text-slate-900">{t('facts.title')}</h2>
        <button
          onClick={() => setShowForm((v) => !v)}
          disabled={!target.canWrite}
          className="px-3 py-1.5 bg-indigo-600 text-white text-sm rounded hover:bg-indigo-700 transition-colors disabled:opacity-50"
        >
          {showForm ? t('facts.closeForm') : t('facts.createFact')}
        </button>
      </div>
      <WriteHint reason={target.blockReason} />

      {showForm && target.canWrite && (
        <form
          onSubmit={handleSubmit}
          className="bg-white border border-slate-200 rounded-lg p-4 space-y-3"
        >
          <FunctionPicker
            options={target.options}
            value={target.functionId}
            onChange={target.setFunctionId}
            functions={incidentFunctions}
          />
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={t('facts.form.text')}
            aria-label={t('facts.form.text')}
            rows={2}
            className="w-full px-3 py-2 border border-slate-300 rounded text-sm focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none"
            required
          />
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <label className="block">
              <span className="block text-xs font-medium text-slate-600 mb-1">
                {t('facts.form.status')}
              </span>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as FactStatus)}
                className="w-full px-3 py-2 border border-slate-300 rounded text-sm bg-white"
              >
                <option value="verified">{t('facts.column.verified')}</option>
                <option value="assumption">{t('facts.column.assumption')}</option>
                <option value="info_need">{t('facts.column.infoNeed')}</option>
              </select>
            </label>
            <label className="block">
              <span className="block text-xs font-medium text-slate-600 mb-1">
                {t('facts.form.source')}
              </span>
              <input
                type="text"
                value={source}
                onChange={(e) => setSource(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded text-sm bg-white"
              />
            </label>
            <label className="block">
              <span className="block text-xs font-medium text-slate-600 mb-1">
                {t('facts.form.logLink')}
              </span>
              <select
                value={logEntryId}
                onChange={(e) => setLogEntryId(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded text-sm bg-white"
              >
                <option value="">{t('facts.form.noLogLink')}</option>
                {logEntries
                  .filter((l) => !l.retracted)
                  .map((l) => (
                    <option key={l.entityId} value={l.entityId}>
                      {shortTitle(l.title)}
                    </option>
                  ))}
              </select>
            </label>
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submitting || !text.trim()}
              className="px-4 py-2 bg-indigo-600 text-white text-sm rounded hover:bg-indigo-700 disabled:opacity-50"
            >
              {submitting ? t('facts.form.saving') : t('facts.form.save')}
            </button>
          </div>
        </form>
      )}

      {/* Filters: owner and function */}
      <div className="flex flex-col md:flex-row gap-2">
        <select
          value={ownerFilter}
          onChange={(e) => setOwnerFilter(e.target.value)}
          aria-label={t('facts.filter.allOwners')}
          className="px-3 py-2 border border-slate-300 rounded text-sm bg-white"
        >
          <option value="">{t('facts.filter.allOwners')}</option>
          {owners.map((o) => (
            <option key={o} value={o}>
              {userName(o)}
            </option>
          ))}
        </select>
        <select
          value={functionFilter}
          onChange={(e) => setFunctionFilter(e.target.value)}
          aria-label={t('facts.filter.allFunctions')}
          className="px-3 py-2 border border-slate-300 rounded text-sm bg-white"
        >
          <option value="">{t('facts.filter.allFunctions')}</option>
          {functions.map((fn) => (
            <option key={fn} value={fn}>
              {functionName(fn)}
            </option>
          ))}
        </select>
        <ShowRetractedToggle value={showRetracted} onChange={setShowRetracted} />
      </div>

      {/* Three-column board */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {COLUMNS.map((col) => {
          const items = visible.filter((f) => f.displayStatus === col.status);
          return (
            <div key={col.status} className={`border-2 ${col.accent} rounded-lg bg-white/60`}>
              <div className="px-3 py-2 border-b border-slate-200 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-700">
                  {t(col.titleKey)}
                </h3>
                <span className="text-xs text-slate-500">{items.length}</span>
              </div>
              <div className="p-2 space-y-2 min-h-[80px]">
                {items.length === 0 ? (
                  <div className="text-center text-xs text-slate-400 py-4">
                    {t('facts.column.empty')}
                  </div>
                ) : (
                  items.map((fact) => (
                    <FactCard
                      key={fact.entityId}
                      fact={fact}
                      columnStatus={col.status}
                      canChangeStatus={canEditEntity(actor, 'fact_item', fact, undefined, incidentStatus)}
                      canRetract={canRetractEntity(actor, 'fact_item', fact, incidentStatus)}
                      onChangeStatus={(s) => void changeStatus(fact.entityId, s)}
                      logEntryTitle={
                        logEntries.find((l) => l.entityId === linkedLogId(fact))?.title
                      }
                      onAnswer={() => {
                        setAnswerFor(fact);
                        setAnswer('');
                      }}
                      onRetract={() => {
                        setRetractFor(fact.entityId);
                        setRetractReason('');
                      }}
                      actions={
                        <EntityActions
                          entity={fact}
                          fieldLabels={fieldLabels}
                          {...resolvePermissions(actor, fact, { incidentStatus })}
                          store={store}
                          actorUserId={authorId}
                        />
                      }
                    />
                  ))
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* An information need is answered with words, not just a new colour. */}
      {answerFor && (
        <Dialog title={t('facts.answer.title')} onClose={() => setAnswerFor(null)}>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!answer.trim()) return;
              void changeStatus(answerFor.entityId, 'verified', answer.trim());
              setAnswerFor(null);
            }}
          >
            <p className="text-sm text-slate-900">
              {(answerFor.lastPut?.payload as { text?: string } | undefined)?.text}
            </p>
            <label className="block">
              <span className="block text-xs font-medium text-slate-600 mb-1">
                {t('facts.answer.label')}
              </span>
              <textarea
                value={answer}
                onChange={(e) => setAnswer(e.target.value)}
                rows={3}
                className="w-full px-3 py-2 border border-slate-300 rounded text-sm"
              />
            </label>
            <p className="text-xs text-slate-500">{t('facts.answer.hint')}</p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAnswerFor(null)}
                className="px-3 py-1.5 text-sm border border-slate-300 rounded hover:bg-slate-50"
              >
                {t('facts.retract.cancel')}
              </button>
              <button
                type="submit"
                disabled={!answer.trim()}
                className="px-3 py-1.5 text-sm bg-indigo-600 text-white rounded hover:bg-indigo-700 disabled:opacity-50"
              >
                {t('facts.answer.save')}
              </button>
            </div>
          </form>
        </Dialog>
      )}

      {/* Retract dialog */}
      {retractFor && (
        <Dialog title={t('facts.retract.title')} onClose={() => setRetractFor(null)}>
          <div className="space-y-3">
            <p className="text-sm text-slate-600">{t('facts.retract.hint')}</p>
            <input
              type="text"
              value={retractReason}
              onChange={(e) => setRetractReason(e.target.value)}
              placeholder={t('facts.retract.reason')}
              aria-label={t('facts.retract.reason')}
              className="w-full px-3 py-2 border border-slate-300 rounded text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setRetractFor(null)}
                className="px-3 py-1.5 text-sm border border-slate-300 rounded hover:bg-slate-50"
              >
                {t('facts.retract.cancel')}
              </button>
              <button
                onClick={() => void handleRetract(retractFor)}
                disabled={!retractReason.trim()}
                className="px-3 py-1.5 text-sm bg-red-600 text-white rounded hover:bg-red-700 disabled:opacity-50"
              >
                {t('facts.retract.confirm')}
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
}

function linkedLogId(fact: FactItemView): string | undefined {
  return (fact.lastPut?.payload as { logEntryId?: string } | undefined)?.logEntryId;
}

function FactCard({
  fact,
  columnStatus,
  canChangeStatus,
  canRetract,
  logEntryTitle,
  onChangeStatus,
  onAnswer,
  onRetract,
  actions,
}: {
  fact: FactItemView;
  columnStatus: FactStatus;
  canChangeStatus: boolean;
  canRetract: boolean;
  /** What the linked log entry says; undefined when it is not on this device. */
  logEntryTitle: string | undefined;
  onChangeStatus: (status: FactStatus) => void;
  onAnswer: () => void;
  onRetract: () => void;
  actions: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const { userName } = useMemberNames();
  const lang = i18n.language === 'en' ? 'en' : 'sv';
  const tz = useDisplayTimeZone();
  const payload = fact.lastPut?.payload as
    | { text?: string; source?: string; status?: FactStatus; logEntryId?: string }
    | undefined;
  const isRefuted = payload?.status === 'refuted';
  const wall = fact.lastPut ? hlcParse(fact.lastPut.hlc).wall : null;

  return (
    <div
      className={`bg-white border border-slate-200 rounded p-3 shadow-sm ${
        isRefuted || fact.retracted ? 'opacity-70' : ''
      }`}
    >
      <p
        className={`text-sm text-slate-900 ${
          isRefuted || fact.retracted ? RETRACTED_TEXT : ''
        }`}
      >
        {payload?.text ?? ''}
      </p>
      {fact.retracted && <RetractedNote reason={retractReasonOf(fact.current)} />}
      <div className="mt-1 flex items-center gap-2 text-xs text-slate-500 flex-wrap">
        {wall && <span>{formatDateTime(new Date(wall).toISOString(), lang, tz)}</span>}
        {fact.lastPut && <span>· {userName(fact.lastPut.authorId)}</span>}
        {payload?.source && <span>· {payload.source}</span>}
        {payload?.logEntryId && (
          <span>
            {logEntryTitle
              ? t('facts.linkedLogTitle', { title: shortTitle(logEntryTitle) })
              : t('facts.linkedLog')}
          </span>
        )}
        {actions}
      </div>
      {/* Status transition actions */}
      <div className="mt-2 flex gap-1 flex-wrap">
        {columnStatus === 'assumption' && !fact.retracted && canChangeStatus && (
          <>
            <button
              onClick={() => onChangeStatus('verified')}
              className="px-2 py-0.5 text-xs bg-green-600 text-white rounded hover:bg-green-700"
            >
              {t('facts.action.verify')}
            </button>
            <button
              onClick={() => onChangeStatus('refuted')}
              className="px-2 py-0.5 text-xs bg-slate-600 text-white rounded hover:bg-slate-700"
            >
              {t('facts.action.refute')}
            </button>
          </>
        )}
        {columnStatus === 'info_need' && !fact.retracted && canChangeStatus && (
          <button
            onClick={onAnswer}
            className="px-2 py-0.5 text-xs bg-green-600 text-white rounded hover:bg-green-700"
          >
            {t('facts.action.answered')}
          </button>
        )}
        {!fact.retracted && canRetract && (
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
