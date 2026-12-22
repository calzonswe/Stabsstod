// Logbook — plan.md §5 / M16
//
// Incident log of events: create form (text, category, event time, source),
// list with filters (category, text search), retract with reason (shown
// struck through), conflict badge/resolve and version history (EntityActions).
// Offline-first: writes go to local Dexie first and sync in the background.

import { formatDateTime, fromDateTimeLocal, toDateTimeLocal, useDisplayTimeZone } from '../time.js';
import { useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useMemberNames } from '../hooks/useMemberNames.js';
import { hlcParse, type Actor, type RecordEnvelope } from '@stabsstod/shared';
import type { LocalStore } from '../localStore.js';
import { useLogbook, type LogEntryDraft, type LogEntryView } from '../hooks/useLogbook.js';
import { Dialog } from '../components/Dialog.js';
import { EntityActions } from '../components/EntityActions.js';
import { ErrorNotice } from '../components/ErrorNotice.js';
import { resolvePermissions } from '../entityPermissions.js';
import { canEditEntity, canRetractEntity, useWriteTarget } from '../writeContext.js';
import { FunctionPicker, WriteHint } from '../components/WriteControls.js';
import { RetractedNote, RETRACTED_TEXT, ShowRetractedToggle, useShowRetracted } from '../components/Retracted.js';
import { retractReasonOf } from '../conflictVisibility.js';

export interface LogbookProps {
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

export default function Logbook({
  store,
  incidentId,
  authorId,
  actor = null,
  incidentStatus,
  functions,
}: LogbookProps) {
  const { t } = useTranslation();
  const tz = useDisplayTimeZone();
  // B11: the record's functionId is one the server accepts for this user
  // (own function; chief/deputy may also pick the whole incident).
  const target = useWriteTarget(actor, 'log_entry', incidentStatus);
  const { entries, loading, error, createEntry, updateEntry, retractEntry, refresh } =
    useLogbook(store, incidentId, authorId, target.functionId);
  const fieldLabels = useMemo(
    () => ({
      text: t('logbook.form.text'),
      category: t('logbook.form.category'),
      eventTime: t('logbook.form.eventTime'),
      source: t('logbook.form.source'),
    }),
    [t],
  );

  const [showForm, setShowForm] = useState(false);
  const [draft, setDraft] = useState<FormValue>(() => ({
    text: '',
    category: 'event',
    eventTime: toDateTimeLocal(new Date().toISOString(), tz),
    source: '',
  }));
  const [editing, setEditing] = useState<LogEntryView | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [searchText, setSearchText] = useState('');
  const [filterCategory, setFilterCategory] = useState('');

  const [retractFor, setRetractFor] = useState<string | null>(null);
  const [retractReason, setRetractReason] = useState('');

  const [showRetracted, setShowRetracted] = useShowRetracted();

  const filtered = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return entries.filter((entry) => {
      // A conflicted retraction stays visible so it can be resolved (B9).
      if (entry.retracted && !entry.conflict && !showRetracted) return false;
      // Search the last put: a retracted entry stays searchable (§5.2).
      const payload = (entry.lastPut ?? entry.current)?.payload as
        | { text?: string; category?: string }
        | undefined;
      if (filterCategory && payload?.category !== filterCategory) return false;
      if (q && !(payload?.text ?? '').toLowerCase().includes(q)) return false;
      return true;
    });
  }, [entries, searchText, filterCategory, showRetracted]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!draft.text.trim() || submitting) return;
    setSubmitting(true);
    try {
      await createEntry(toDraft(draft, tz));
      setDraft((d) => ({ ...d, text: '', source: '' }));
      setShowForm(false);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRetract(entityId: string) {
    if (!retractReason.trim()) return;
    await retractEntry(entityId, retractReason.trim());
    setRetractFor(null);
    setRetractReason('');
  }

  if (loading) {
    return <div className="text-center py-10">{t('logbook.loading')}</div>;
  }

  return (
    <div className="space-y-4">
      {error && <ErrorNotice message={error} onRetry={() => void refresh()} />}

      <div className="flex items-center justify-between gap-4">
        <h2 className="text-lg font-semibold text-slate-900">{t('logbook.title')}</h2>
        <button
          onClick={() => setShowForm((v) => !v)}
          disabled={!target.canWrite}
          className="px-3 py-1.5 bg-indigo-600 text-white text-sm rounded hover:bg-indigo-700 transition-colors disabled:opacity-50"
        >
          {showForm ? t('logbook.closeForm') : t('logbook.createEntry')}
        </button>
      </div>
      <WriteHint reason={target.blockReason} />

      {showForm && target.canWrite && (
        <form
          onSubmit={handleSubmit}
          className="bg-white border border-slate-200 rounded-lg p-4 space-y-3"
        >
          <div className="rounded bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-800">
            {t('logbook.publicRecordReminder')}
          </div>
          <LogText value={draft} onChange={setDraft} />
          <FunctionPicker
            options={target.options}
            value={target.functionId}
            onChange={target.setFunctionId}
            functions={functions}
          />
          <LogFields value={draft} onChange={setDraft} />
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submitting || !draft.text.trim()}
              className="px-4 py-2 bg-indigo-600 text-white text-sm rounded hover:bg-indigo-700 disabled:opacity-50"
            >
              {submitting ? t('logbook.form.saving') : t('logbook.form.save')}
            </button>
          </div>
        </form>
      )}

      {/* Filters */}
      <div className="flex flex-col md:flex-row gap-2">
        <input
          type="search"
          value={searchText}
          onChange={(e) => setSearchText(e.target.value)}
          placeholder={t('logbook.filter.search')}
          aria-label={t('logbook.filter.search')}
          className="flex-1 px-3 py-2 border border-slate-300 rounded text-sm bg-white"
        />
        <select
          value={filterCategory}
          onChange={(e) => setFilterCategory(e.target.value)}
          aria-label={t('logbook.filter.allCategories')}
          className="px-3 py-2 border border-slate-300 rounded text-sm bg-white"
        >
          <option value="">{t('logbook.filter.allCategories')}</option>
          <option value="event">{t('logbook.category.event')}</option>
          <option value="info">{t('logbook.category.info')}</option>
          <option value="decision">{t('logbook.category.decision')}</option>
          <option value="contact">{t('logbook.category.contact')}</option>
          <option value="other">{t('logbook.category.other')}</option>
        </select>
        <ShowRetractedToggle value={showRetracted} onChange={setShowRetracted} />
      </div>

      {/* Entries */}
      <div className="space-y-2">
        {filtered.length === 0 ? (
          <div className="text-center py-8 text-slate-500 border border-dashed border-slate-200 rounded">
            {t('logbook.empty')}
          </div>
        ) : (
          filtered.map((entry) => (
            <LogEntryRow
              key={entry.entityId}
              entry={entry}
              canRetract={canRetractEntity(actor, 'log_entry', entry, incidentStatus)}
              // A conflict is settled first (the badge); an edit would hide it.
              canEdit={
                !entry.conflict &&
                canEditEntity(actor, 'log_entry', entry, undefined, incidentStatus)
              }
              onEdit={() => setEditing(entry)}
              onRetract={() => {
                setRetractFor(entry.entityId);
                setRetractReason('');
              }}
              actions={
                <EntityActions
                  entity={entry}
                  fieldLabels={fieldLabels}
                  {...resolvePermissions(actor, entry, { incidentStatus })}
                  store={store}
                  actorUserId={authorId}
                />
              }
            />
          ))
        )}
      </div>

      {editing && (
        <EditEntryDialog
          entry={editing}
          newerArrived={
            headIds(entries.find((e) => e.entityId === editing.entityId)) !== headIds(editing)
          }
          onClose={() => setEditing(null)}
          onSave={async (changed) => {
            await updateEntry(
              editing,
              changed,
              editing.heads.map((h) => h.id),
            );
            setEditing(null);
          }}
        />
      )}

      {/* Retract dialog */}
      {retractFor && (
        <Dialog title={t('logbook.retract.title')} onClose={() => setRetractFor(null)}>
          <div className="space-y-3">
            <p className="text-sm text-slate-600">{t('logbook.retract.hint')}</p>
            <input
              type="text"
              value={retractReason}
              onChange={(e) => setRetractReason(e.target.value)}
              placeholder={t('logbook.retract.reason')}
              aria-label={t('logbook.retract.reason')}
              className="w-full px-3 py-2 border border-slate-300 rounded text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setRetractFor(null)}
                className="px-3 py-1.5 text-sm border border-slate-300 rounded hover:bg-slate-50"
              >
                {t('logbook.retract.cancel')}
              </button>
              <button
                onClick={() => void handleRetract(retractFor)}
                disabled={!retractReason.trim()}
                className="px-3 py-1.5 text-sm bg-red-600 text-white rounded hover:bg-red-700 disabled:opacity-50"
              >
                {t('logbook.retract.confirm')}
              </button>
            </div>
          </div>
        </Dialog>
      )}

    </div>
  );
}

interface FormValue {
  text: string;
  category: LogEntryDraft['category'];
  /** Local date and time, as the input shows it. */
  eventTime: string;
  source: string;
}

interface FieldsProps {
  value: FormValue;
  onChange: (value: FormValue) => void;
}

const CATEGORIES: LogEntryDraft['category'][] = ['event', 'info', 'decision', 'contact', 'other'];

const FIELD = 'w-full px-3 py-2 border border-slate-300 rounded text-sm bg-white';

function toDraft(v: FormValue, tz: string): LogEntryDraft {
  return {
    text: v.text.trim(),
    category: v.category,
    eventTime: fromDateTimeLocal(v.eventTime, tz),
    source: v.source.trim() || undefined,
  };
}

function LogText({ value, onChange }: FieldsProps) {
  const { t } = useTranslation();
  return (
    <textarea
      value={value.text}
      onChange={(e) => onChange({ ...value, text: e.target.value })}
      placeholder={t('logbook.form.text')}
      aria-label={t('logbook.form.text')}
      rows={3}
      className={`${FIELD} focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none`}
      required
    />
  );
}

function LogFields({ value, onChange }: FieldsProps) {
  const { t } = useTranslation();
  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
      <label className="block">
        <span className="block text-xs font-medium text-slate-600 mb-1">
          {t('logbook.form.category')}
        </span>
        <select
          value={value.category}
          onChange={(e) =>
            onChange({ ...value, category: e.target.value as FormValue['category'] })
          }
          className={FIELD}
        >
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {t(`logbook.category.${c}`)}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className="block text-xs font-medium text-slate-600 mb-1">
          {t('logbook.form.eventTime')}
        </span>
        <input
          type="datetime-local"
          value={value.eventTime}
          onChange={(e) => onChange({ ...value, eventTime: e.target.value })}
          className={FIELD}
        />
      </label>
      <label className="block">
        <span className="block text-xs font-medium text-slate-600 mb-1">
          {t('logbook.form.source')}
        </span>
        <input
          type="text"
          value={value.source}
          onChange={(e) => onChange({ ...value, source: e.target.value })}
          className={FIELD}
        />
      </label>
    </div>
  );
}

function headIds(entry: LogEntryView | undefined): string {
  return (entry?.heads ?? [])
    .map((h) => h.id)
    .sort()
    .join(',');
}

function EditEntryDialog({
  entry,
  newerArrived,
  onClose,
  onSave,
}: {
  entry: LogEntryView;
  newerArrived: boolean;
  onClose: () => void;
  onSave: (draft: LogEntryDraft) => Promise<void>;
}) {
  const { t } = useTranslation();
  const tz = useDisplayTimeZone();
  const [original] = useState(() => entry.lastPut!.payload as LogEntryDraft);
  const [initial] = useState<FormValue>(() => ({
    text: original.text,
    category: original.category,
    eventTime: toDateTimeLocal(original.eventTime, tz),
    source: original.source ?? '',
  }));
  const [value, setValue] = useState(initial);
  const [saving, setSaving] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!value.text.trim() || saving) return;
    setSaving(true);
    const changed = toDraft(value, tz);
    // The input has no seconds: an untouched time keeps its exact value.
    if (value.eventTime === initial.eventTime) changed.eventTime = original.eventTime;
    await onSave(changed);
  }

  return (
    <Dialog title={t('logbook.edit.title')} onClose={onClose} widthClass="max-w-2xl">
      <form onSubmit={(e) => void save(e)} className="space-y-3">
        <p className="text-sm text-slate-600">{t('logbook.edit.hint')}</p>
        {newerArrived && (
          <p
            role="status"
            className="rounded bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-800"
          >
            {t('editor.newerVersion')}
          </p>
        )}
        <LogText value={value} onChange={setValue} />
        <LogFields value={value} onChange={setValue} />
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 text-sm border border-slate-300 rounded hover:bg-slate-50"
          >
            {t('logbook.retract.cancel')}
          </button>
          <button
            type="submit"
            disabled={saving || !value.text.trim()}
            className="px-3 py-1.5 text-sm bg-indigo-600 text-white rounded hover:bg-indigo-700 disabled:opacity-50"
          >
            {t('logbook.form.save')}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function LogEntryRow({
  entry,
  canEdit,
  canRetract,
  onEdit,
  onRetract,
  actions,
}: {
  entry: LogEntryView;
  canEdit: boolean;
  canRetract: boolean;
  onEdit: () => void;
  onRetract: () => void;
  actions: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const { userName } = useMemberNames();
  const lang = i18n.language === 'en' ? 'en' : 'sv';
  const tz = useDisplayTimeZone();
  // Display the last put payload — after a retract, `current` is the retract
  // record (payload = {reason}) and the original text lives in history.
  const display = entry.lastPut ?? entry.current;
  const payload = display?.payload as
    | { text?: string; category?: string; source?: string }
    | undefined;
  const timeOf = (r: RecordEnvelope) =>
    formatDateTime(new Date(hlcParse(r.hlc).wall).toISOString(), lang, tz);
  // Who wrote the entry and when; a correction is noted after it.
  const first = entry.firstPut ?? display;
  const changed = entry.lastPut && entry.lastPut.id !== first?.id ? entry.lastPut : null;

  return (
    <div
      className={`bg-white border rounded-lg p-4 ${
        entry.retracted ? 'border-slate-200 opacity-70' : 'border-slate-200'
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 mb-1 flex-wrap">
            {payload?.category && (
              <span className="px-2 py-0.5 rounded text-xs bg-slate-100 text-slate-600">
                {t(`logbook.category.${payload.category}`)}
              </span>
            )}
            {entry.retracted && <RetractedNote reason={retractReasonOf(entry.current)} />}
          </div>
          <p
            className={`text-sm text-slate-900 ${
              entry.retracted ? RETRACTED_TEXT : ''
            }`}
          >
            {payload?.text ?? ''}
          </p>
          <div className="mt-1 text-xs text-slate-500">
            {first ? timeOf(first) : ''}
            {payload?.source ? ` · ${t('logbook.form.source')}: ${payload.source}` : ''}
            {first ? ` · ${userName(first.authorId)}` : ''}
            {changed && (
              <span>
                {' · '}
                {t('logbook.changed', { time: timeOf(changed), name: userName(changed.authorId) })}
              </span>
            )}
          </div>
        </div>
        <div className="flex gap-1 shrink-0 items-start">
          {actions}
          {!entry.retracted && canEdit && (
            <button
              onClick={onEdit}
              className="px-2 py-1 text-xs border border-slate-300 text-slate-700 rounded hover:bg-slate-50"
            >
              {t('logbook.edit')}
            </button>
          )}
          {!entry.retracted && canRetract && (
            <button
              onClick={onRetract}
              className="px-2 py-1 text-xs border border-red-200 text-red-600 rounded hover:bg-red-50"
            >
              {t('history.retract')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
