// Timeline — plan.md §5 / M23
//
// "Tidslinje" tab: horizontal timeline with zoom (hours/days/weeks) showing
// manual timeline_event records plus **derived** items (task deadlines,
// decisions — briefings/shifts arrive in M24/M25). Internal events render
// below the axis line, external above. Colours follow the M22 convention
// (meeting blue, deadline red) extended per event type; shown as legend only.
//
// Performance: the visible time window is windowed — only items within the
// current scroll window (+ one viewport buffer) are rendered, so a few hundred
// events stay responsive.

import { formatDate, formatDateTime, formatTime, fromDateTimeLocal, toDateTimeLocal, useDisplayTimeZone } from '../time.js';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  type Actor,
  type TimelineEventPayload,
  type TimelineItem,
} from '@stabsstod/shared';
import type { LocalStore, MaterializedEntity } from '../localStore.js';
import { useTimeline, type TimelineEventDraft } from '../hooks/useTimeline.js';
import { useEntityVersions } from '../hooks/useEntityVersions.js';
import { Dialog } from '../components/Dialog.js';
import { EntityActions } from '../components/EntityActions.js';
import { ErrorNotice } from '../components/ErrorNotice.js';
import { resolvePermissions } from '../entityPermissions.js';
import { canRetractEntity, useWriteTarget } from '../writeContext.js';
import { FunctionPicker, WriteHint } from '../components/WriteControls.js';
import { RetractedNote, RETRACTED_TEXT, ShowRetractedToggle, useShowRetracted } from '../components/Retracted.js';
import { withRetractions } from '../conflictVisibility.js';

export interface TimelineProps {
  store: LocalStore | null;
  incidentId: string;
  authorId: string;
  actor: Actor | null;
  /** Incident status: a closed incident is read-only (plan.md §7 / M36). */
  incidentStatus?: string;
  /** Incident functions (names for the function picker). */
  functions?: { id: string; name: string }[];
}

export default function Timeline({
  store,
  incidentId,
  authorId,
  actor,
  incidentStatus,
  functions,
}: TimelineProps) {
  const { t } = useTranslation();
  useDisplayTimeZone(); // re-render when the display zone changes
  const {
    items,
    manualEvents,
    loading,
    error,
    createEvent,
    retractEvent,
    refresh,
  } = useTimeline(store, incidentId, authorId);
  const [showForm, setShowForm] = useState(false);
  const [retractFor, setRetractFor] = useState<string | null>(null);
  const [retractReason, setRetractReason] = useState('');

  // B9: versions of the manual events (the markers are too small to carry
  // the conflict/history controls, so they get a compact list below).
  // D5 (§5.2): the time axis shows live events only; the compact list
  // below also lists retracted events, struck through with the reason,
  // unless toggled off (a conflicted retraction always stays, B9).
  const eventVersions = useEntityVersions(store, incidentId, TIMELINE_TYPES);
  const [showRetracted, setShowRetracted] = useShowRetracted();
  const versionedEvents = useMemo(
    () =>
      withRetractions(Array.from(eventVersions.values()), (id) => eventVersions.get(id), showRetracted)
        .sort((a, b) => eventTime(a).localeCompare(eventTime(b))),
    [eventVersions, showRetracted],
  );
  const hasConflict = versionedEvents.some((v) => v.conflict);
  const fieldLabels = useMemo(
    () => ({
      title: t('timeline.form.title'),
      time: t('timeline.form.time'),
      endTime: t('timeline.field.endTime'),
      type: t('timeline.form.type'),
      scope: t('timeline.form.scope'),
    }),
    [t],
  );

  // timeline_event (plan.md §7): chief/deputy any; function_lead own
  // function (picker when several). Same check as the server's push (B11).
  const target = useWriteTarget(actor, 'timeline_event', incidentStatus);
  const canCreate = target.canWrite;

  // Retract: original author or chief/deputy, and write on the event's
  // function — exactly what the server checks.
  const retractableIds = useMemo(() => {
    const s = new Set<string>();
    if (!actor) return s;
    for (const e of manualEvents) {
      if (e.retracted) continue;
      const entity = eventVersions.get(e.entityId);
      if (entity && canRetractEntity(actor, 'timeline_event', entity, incidentStatus)) {
        s.add(e.entityId);
      }
    }
    return s;
  }, [actor, manualEvents, eventVersions, incidentStatus]);

  if (loading) {
    return <div className="text-center py-10">{t('timeline.loading')}</div>;
  }

  return (
    <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
      {error && <ErrorNotice message={error} onRetry={() => void refresh()} />}
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-slate-900">{t('timeline.title')}</h2>
        <button
          onClick={() => setShowForm((v) => !v)}
          disabled={!canCreate}
          className="px-3 py-1.5 text-sm border border-slate-300 rounded hover:bg-slate-50 disabled:opacity-50"
        >
          {showForm ? t('timeline.cancel') : t('timeline.newEvent')}
        </button>
      </div>
      <WriteHint reason={target.blockReason} />

      {showForm && canCreate && (
        <EventForm
          onCreate={createEvent}
          formFunctionId={target.functionId}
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

      <TimelineView
        items={items}
        retractableIds={retractableIds}
        onRetractClick={(entityId) => {
          setRetractFor(entityId);
          setRetractReason('');
        }}
      />

      <ShowRetractedToggle value={showRetracted} onChange={setShowRetracted} />
      {versionedEvents.length > 0 && (
        <details open={hasConflict} className="border border-slate-200 rounded p-2 text-sm">
          <summary className="cursor-pointer text-slate-700">
            {t('timeline.versions.summary', { count: versionedEvents.length })}
          </summary>
          <ul className="mt-2 space-y-1">
            {versionedEvents.map((v) => {
              const p = (v.current?.kind === 'put' ? v.current.payload : null) as
                | { title?: string; time?: string }
                | null;
              return (
                <li key={v.entityId} className="flex items-center justify-between gap-2">
                  <span className="truncate">
                    <span className={v.retracted ? RETRACTED_TEXT : ''}>
                      {p?.title ?? v.entityId}
                      {p?.time ? ` · ${formatDateTime(p.time)}` : ''}
                    </span>{' '}
                    {v.retracted && <RetractedNote reason={v.retractReason} />}
                  </span>
                  <EntityActions
                    entity={v}
                    fieldLabels={fieldLabels}
                    {...resolvePermissions(actor, v, { incidentStatus })}
                    store={store}
                    actorUserId={authorId}
                  />
                </li>
              );
            })}
          </ul>
        </details>
      )}

      {retractFor && (
        <Dialog title={t('timeline.retract.title')} onClose={() => setRetractFor(null)}>
          <div className="space-y-3">
            <input
              value={retractReason}
              onChange={(e) => setRetractReason(e.target.value)}
              placeholder={t('timeline.retract.reason')}
              aria-label={t('timeline.retract.reason')}
              className="w-full px-3 py-2 border border-slate-300 rounded text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setRetractFor(null)}
                className="px-3 py-1.5 text-sm border border-slate-300 rounded hover:bg-slate-50"
              >
                {t('timeline.retract.cancel')}
              </button>
              <button
                onClick={() => {
                  void retractEvent(retractFor, retractReason.trim());
                  setRetractFor(null);
                  setRetractReason('');
                }}
                disabled={!retractReason.trim()}
                className="px-3 py-1.5 text-sm bg-red-600 text-white rounded hover:bg-red-700 disabled:opacity-50"
              >
                {t('timeline.retract.confirm')}
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </section>
  );
}

const TIMELINE_TYPES = ['timeline_event'] as const;

function eventTime(v: MaterializedEntity): string {
  const p = v.current?.payload as { time?: unknown } | undefined;
  return typeof p?.time === 'string' ? p.time : '';
}

// ---------------------------------------------------------------------------

export type TimelineZoom = 'hours' | 'days' | 'weeks';

const ZOOMS: Record<TimelineZoom, { unitMs: number; unitPx: number }> = {
  hours: { unitMs: 3_600_000, unitPx: 120 },
  days: { unitMs: 86_400_000, unitPx: 120 },
  weeks: { unitMs: 604_800_000, unitPx: 120 },
};

const TRACK_H = 190;
const AXIS_Y = 92;
const PAD_MS = 6 * 3_600_000;

// Colours as in M22: meeting blue, deadline red — extended for the remaining
// types (other = black).
const TYPE_STYLES: Record<
  TimelineEventPayload['type'],
  { dot: string; label: string }
> = {
  meeting: { dot: 'bg-blue-600 border-blue-600', label: 'border-blue-300 text-blue-900' },
  deadline: { dot: 'bg-red-600 border-red-600', label: 'border-red-300 text-red-900' },
  decision: { dot: 'bg-indigo-600 border-indigo-600', label: 'border-indigo-300 text-indigo-900' },
  milestone: { dot: 'bg-emerald-600 border-emerald-600', label: 'border-emerald-300 text-emerald-900' },
  external: { dot: 'bg-amber-500 border-amber-500', label: 'border-amber-300 text-amber-900' },
  other: { dot: 'bg-slate-700 border-slate-700', label: 'border-slate-300 text-slate-900' },
};

function formatTickTime(ms: number, zoom: TimelineZoom): string {
  const iso = new Date(ms).toISOString();
  return zoom === 'hours' ? formatTime(iso) : formatDate(iso);
}

function formatItemTime(iso: string): string {
  return formatDateTime(iso);
}

export interface TimelineViewProps {
  items: TimelineItem[];
  /** Manual events the actor may retract (entityId set). */
  retractableIds?: Set<string>;
  onRetractClick?: (entityId: string) => void;
}

export function TimelineView({ items, retractableIds, onRetractClick }: TimelineViewProps) {
  const { t } = useTranslation();
  const [zoom, setZoom] = useState<TimelineZoom>('days');
  const [scrollLeft, setScrollLeft] = useState(0);
  const scrollerRef = useRef<HTMLDivElement>(null);


  const times = useMemo(
    () => items.map((i) => new Date(i.time).getTime()),
    [items],
  );
  const minTime = times.length ? Math.min(...times) : Date.now();
  const maxTime = times.length ? Math.max(...times) : minTime + 86_400_000;

  const origin = minTime - PAD_MS;
  const pxPerMs = ZOOMS[zoom].unitPx / ZOOMS[zoom].unitMs;
  const viewportWidth = scrollerRef.current?.clientWidth || 800;
  const viewportMs = viewportWidth / pxPerMs;
  const bufferMs = viewportMs;
  const rangeStart = origin + scrollLeft / pxPerMs;
  const rangeEnd = rangeStart + viewportMs;
  const trackWidth = Math.max((maxTime + PAD_MS - origin) * pxPerMs, viewportWidth);

  // Open (and re-zoom) scrolled to "now" — a quarter of the viewport in —
  // instead of the oldest item, which could be days or years back (D5).
  useEffect(() => {
    const maxScroll = Math.max(0, trackWidth - viewportWidth);
    const target = Math.min(
      maxScroll,
      Math.max(0, (Date.now() - origin) * pxPerMs - viewportWidth / 4),
    );
    if (scrollerRef.current) {
      scrollerRef.current.scrollLeft = target;
    }
    setScrollLeft(target);
    // Re-run when the zoom or the time range's start changes, not on scroll.
  }, [zoom, origin]);

  // Windowing: only render items inside the visible window + one buffer.
  const visible = items.filter((i) => {
    const tm = new Date(i.time).getTime();
    return tm >= rangeStart - bufferMs && tm <= rangeEnd + bufferMs;
  });

  const interval = ZOOMS[zoom].unitMs;
  const ticks: number[] = [];
  for (
    let tm = Math.ceil((rangeStart - bufferMs) / interval) * interval;
    tm <= rangeEnd + bufferMs;
    tm += interval
  ) {
    ticks.push(tm);
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex gap-1 text-sm">
          {(['hours', 'days', 'weeks'] as const).map((z) => (
            <button
              key={z}
              onClick={() => setZoom(z)}
              className={
                zoom === z
                  ? 'px-2 py-1 rounded border border-indigo-600 text-indigo-600 bg-indigo-50'
                  : 'px-2 py-1 rounded border border-slate-300 text-slate-600 hover:bg-slate-50'
              }
            >
              {t(`timeline.zoom.${z}`)}
            </button>
          ))}
        </div>
        <div className="text-xs text-slate-500">
          {`${items.length} ${t('timeline.itemsCount')}`}
        </div>
      </div>

      <div className="text-xs text-slate-500">{t('timeline.legend')}</div>

      {items.length === 0 && (
        <div className="text-center py-8 text-slate-500 border border-dashed border-slate-200 rounded">
          {t('timeline.empty')}
        </div>
      )}

      <div
        ref={scrollerRef}
        onScroll={(e) => setScrollLeft(e.currentTarget.scrollLeft)}
        className="overflow-x-auto border border-slate-200 rounded"
      >
        <div
          style={{ position: 'relative', width: trackWidth, height: TRACK_H }}
        >
          {/* Axis line: internal below, external above. */}
          <div
            style={{
              position: 'absolute',
              top: AXIS_Y,
              left: 0,
              right: 0,
              height: 2,
              background: '#94a3b8',
            }}
          />
          {ticks.map((tm) => (
            <div
              key={tm}
              style={{
                position: 'absolute',
                top: 0,
                height: TRACK_H,
                width: 0,
                left: (tm - origin) * pxPerMs,
              }}
            >
              <div
                style={{
                  position: 'absolute',
                  top: AXIS_Y - 5,
                  height: 10,
                  width: 1,
                  background: 'var(--color-slate-300)',
                }}
              />
              <div
                className="absolute text-[10px] text-slate-500 whitespace-nowrap"
                style={{ top: TRACK_H - 16, transform: 'translateX(-50%)' }}
              >
                {formatTickTime(tm, zoom)}
              </div>
            </div>
          ))}
          {visible.map((item) => (
            <Marker
              key={item.id}
              item={item}
              left={(new Date(item.time).getTime() - origin) * pxPerMs}
              retractable={
                item.refEntityId ? (retractableIds?.has(item.refEntityId) ?? false) : false
              }
              onRetractClick={onRetractClick}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function Marker({
  item,
  left,
  retractable,
  onRetractClick,
}: {
  item: TimelineItem;
  left: number;
  retractable: boolean;
  onRetractClick?: (entityId: string) => void;
}) {
  const { t } = useTranslation();
  const external = item.scope === 'external';
  const style = TYPE_STYLES[item.type];

  return (
    <div
      data-testid="timeline-item"
      data-scope={item.scope}
      style={{ position: 'absolute', top: 0, height: TRACK_H, width: 0, left }}
    >
      {/* Stem to the axis. */}
      <div
        style={{
          position: 'absolute',
          left: -1,
          top: external ? 44 : AXIS_Y,
          height: external ? AXIS_Y - 44 : 14,
          width: 2,
          background: '#94a3b8',
        }}
      />
      {/* Dot on the axis. */}
      <div
        className={`absolute rounded-full border-2 ${style.dot}`}
        style={{ left: -5, top: AXIS_Y - 5, width: 10, height: 10 }}
      />
      {/* Label: external above the axis, internal below. */}
      <div
        data-testid="timeline-label"
        className={`absolute border rounded px-1 py-0.5 text-xs bg-white ${style.label}`}
        style={{
          left: -60,
          width: 120,
          top: external ? 4 : AXIS_Y + 16,
          textAlign: 'center',
        }}
      >
        <span className="block truncate font-medium">{item.title}</span>
        <span className="block truncate text-[10px] opacity-70">
          {formatItemTime(item.time)}
        </span>
        {retractable && (
          <button
            type="button"
            aria-label={t('timeline.remove')}
            title={t('timeline.remove')}
            onClick={() => item.refEntityId && onRetractClick?.(item.refEntityId)}
            className="absolute -top-2 -right-2 text-xs px-0.5 bg-white border border-red-200 rounded-full text-red-600 hover:bg-red-50"
          >
            ×
          </button>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

function EventForm({
  onCreate,
  formFunctionId,
  onDone,
  picker,
}: {
  onCreate: (draft: TimelineEventDraft, functionId: string | null) => Promise<void>;
  formFunctionId: string | null;
  onDone: () => void;
  picker?: ReactNode;
}) {
  const { t } = useTranslation();

  const tz = useDisplayTimeZone();
  const [title, setTitle] = useState('');
  const [time, setTime] = useState(() => toDateTimeLocal(new Date().toISOString(), tz));
  const [endTime, setEndTime] = useState('');
  const [type, setType] = useState<TimelineEventPayload['type']>('meeting');
  const [scope, setScope] = useState<TimelineEventPayload['scope']>('internal');
  const [saving, setSaving] = useState(false);

  async function handleSave() {
    if (saving || !title.trim() || !time) return;
    setSaving(true);
    try {
      await onCreate(
        {
          title: title.trim(),
          time: fromDateTimeLocal(time, tz),
          endTime: endTime ? fromDateTimeLocal(endTime, tz) : undefined,
          type,
          scope,
        },
        formFunctionId,
      );
      onDone();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="border border-slate-300 rounded p-3 space-y-3">
      {picker}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={t('timeline.form.title')}
          className="px-3 py-2 border border-slate-300 rounded text-sm"
        />
        <input
          value={time}
          onChange={(e) => setTime(e.target.value)}
          type="datetime-local"
          aria-label={t('timeline.form.time')}
          className="px-2 py-2 border border-slate-300 rounded text-sm"
        />
        <input
          value={endTime}
          onChange={(e) => setEndTime(e.target.value)}
          type="datetime-local"
          aria-label={t('timeline.form.endTime')}
          placeholder={t('timeline.form.endTime')}
          className="px-2 py-2 border border-slate-300 rounded text-sm"
        />
        <div className="grid grid-cols-2 gap-2">
          <select
            value={type}
            onChange={(e) => setType(e.target.value as TimelineEventPayload['type'])}
            aria-label={t('timeline.form.type')}
            className="px-2 py-2 border border-slate-300 rounded text-sm"
          >
            {(['meeting', 'deadline', 'decision', 'milestone', 'external', 'other'] as const).map(
              (ty) => (
                <option key={ty} value={ty}>
                  {t(`timeline.type.${ty}`)}
                </option>
              ),
            )}
          </select>
          <select
            value={scope}
            onChange={(e) => setScope(e.target.value as TimelineEventPayload['scope'])}
            aria-label={t('timeline.form.scope')}
            className="px-2 py-2 border border-slate-300 rounded text-sm"
          >
            {(['internal', 'external'] as const).map((s) => (
              <option key={s} value={s}>
                {t(`timeline.scope.${s}`)}
              </option>
            ))}
          </select>
        </div>
      </div>
      <button
        onClick={() => void handleSave()}
        disabled={saving || !title.trim() || !time}
        className="px-3 py-1.5 text-sm bg-indigo-600 text-white rounded hover:bg-indigo-700 disabled:opacity-50"
      >
        {saving ? t('timeline.form.saving') : t('timeline.form.save')}
      </button>
    </div>
  );
}
