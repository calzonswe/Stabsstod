// Home page: my open incidents, what waits for me and my tasks in all of them.
//
// Everything is read from the records on this device, so the page works
// offline; when online each incident is first brought up to date.
import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  selectMyTasks,
  selectNeedsAttention,
  type AttentionItem,
  type HomeIdentity,
  type IncidentRole,
  type RecordEnvelope,
} from '@stabsstod/shared';
import { useAuth } from '../contexts/AuthContext.js';
import { cachedIncidents } from '../contexts/IncidentMetaContext.js';
import { attentionLabelKey, attentionTab, attentionText } from '../attention.js';
import { incidentLanding } from '../incidentLanding.js';
import { LocalStore } from '../localStore.js';
import { refreshIncidents } from '../sync/refreshIncidents.js';
import { formatDateTime, useDisplayTimeZone } from '../time.js';

interface HomeIncident {
  id: string;
  name: string;
  role: string;
  status: string;
  functionIds: string[];
}

/** The user's open incidents: from the server, else those opened on this device. */
async function loadIncidents(userId: string): Promise<HomeIncident[]> {
  const cached = cachedIncidents(userId);
  let rows: { id: string; name: string; role: string; status?: unknown; functionIds?: unknown }[];
  try {
    const res = await fetch('/api/incidents', { credentials: 'include' });
    if (!res.ok) throw new Error(`API /api/incidents failed: ${res.status}`);
    const body = (await res.json()) as { incidents?: HomeIncident[] };
    if (!Array.isArray(body.incidents)) throw new Error('API /api/incidents: unexpected answer');
    rows = body.incidents;
  } catch (err) {
    console.warn('Could not load the incidents; using those on this device:', err);
    rows = cached;
  }
  return rows
    .map((r) => ({
      id: r.id,
      name: r.name,
      role: r.role,
      status: String(r.status ?? 'active'),
      functionIds: Array.isArray(r.functionIds) ? (r.functionIds as string[]) : [],
    }))
    .filter((i) => i.status !== 'closed');
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="bg-white border border-slate-200 rounded-lg shadow-sm p-4">
      <h2 className="font-semibold text-slate-900 mb-3">{title}</h2>
      {children}
    </section>
  );
}

const ROW = 'flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2 text-sm';
const LINK = 'text-indigo-600 hover:text-indigo-700';

export default function Home() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'en' ? 'en' : 'sv';
  const tz = useDisplayTimeZone();
  const { user, markSessionExpired } = useAuth();
  const userId = user?.id;
  const [incidents, setIncidents] = useState<HomeIncident[] | null>(null);
  const [records, setRecords] = useState<Map<string, RecordEnvelope[]>>(new Map());
  const [refreshing, setRefreshing] = useState(true);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!userId) return;
    const store = new LocalStore({ userId });
    const abort = new AbortController();
    let ids: string[] = [];
    const read = async () => {
      const entries = await Promise.all(
        ids.map(async (id) => [id, await store.getRecordsByIncident(id)] as const),
      );
      if (!abort.signal.aborted) setRecords(new Map(entries));
    };
    const readSafely = () =>
      read().catch((err: unknown) => {
        if (!abort.signal.aborted) console.error('Home: could not read the local records:', err);
      });
    const off = store.subscribe(() => void readSafely());
    const work = (async () => {
      const list = await loadIncidents(userId);
      if (abort.signal.aborted) return;
      ids = list.map((i) => i.id);
      await readSafely();
      if (abort.signal.aborted) return;
      setIncidents(list);
      await refreshIncidents(store, userId, ids, {
        onUnauthorized: markSessionExpired,
        signal: abort.signal,
      });
      if (!abort.signal.aborted) setRefreshing(false);
    })();
    return () => {
      abort.abort();
      off();
      void work.finally(() => store.close());
    };
    // markSessionExpired is a new function on every render; it only sets state.
  }, [userId]);

  const { attention, tasks, missing } = useMemo(() => {
    const attention: { incident: HomeIncident; item: AttentionItem }[] = [];
    const tasks: { incident: HomeIncident; task: ReturnType<typeof selectMyTasks>[number] }[] = [];
    const missing: HomeIncident[] = [];
    for (const incident of incidents ?? []) {
      const recs = records.get(incident.id) ?? [];
      if (recs.length === 0) missing.push(incident);
      const me: HomeIdentity = {
        userId: userId ?? '',
        functionIds: incident.functionIds,
        role: incident.role as IncidentRole,
      };
      for (const item of selectNeedsAttention(recs, me, now)) attention.push({ incident, item });
      for (const task of selectMyTasks(recs, me, now)) tasks.push({ incident, task });
    }
    return { attention, tasks, missing };
  }, [incidents, records, userId, now]);

  if (incidents === null) {
    return <p className="text-center py-10 text-slate-600">{t('common.loading')}</p>;
  }

  const note = (id: string) => (
    <span className="text-xs text-slate-500">{incidents.find((i) => i.id === id)?.name}</span>
  );

  return (
    <div className="max-w-4xl mx-auto px-4 space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">{t('home.title')}</h1>
        <p className="text-slate-600">{t('home.subtitle')}</p>
      </div>

      <Section title={t('home.incidents')}>
        {incidents.length === 0 ? (
          <p className="text-sm text-slate-500">{t('home.incidents.none')}</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {incidents.map((i) => (
              <li key={i.id} className={ROW}>
                <Link to={incidentLanding(i.id, i.role)} className={`${LINK} font-medium`}>
                  {i.name}
                </Link>
                <span className="text-xs text-slate-500">
                  {t(`shifts.role.${i.role}`, { defaultValue: i.role })} ·{' '}
                  {t(`incidents.status.${i.status}`, { defaultValue: i.status })}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      {incidents.length > 0 && (
        <>
          <Section title={t('functionHome.attention')}>
            {attention.length === 0 ? (
              <p className="text-sm text-slate-500">
                {refreshing ? t('common.loading') : t('functionHome.attention.none')}
              </p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {attention.map(({ incident, item }) => (
                  <li key={`${incident.id}-${item.kind}-${item.id}`} className={ROW}>
                    <Link to={`/incidents/${incident.id}?${attentionTab(item)}`} className={LINK}>
                      <span className="font-medium">{t(attentionLabelKey(item))}</span>{' '}
                      {attentionText(item)}
                    </Link>
                    {note(incident.id)}
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section title={t('functionHome.tasks')}>
            {tasks.length === 0 ? (
              <p className="text-sm text-slate-500">
                {refreshing ? t('common.loading') : t('functionHome.tasks.none')}
              </p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {tasks.map(({ incident, task }) => (
                  <li key={task.entityId} className={ROW}>
                    <Link to={`/incidents/${incident.id}?tab=coordination`} className={LINK}>
                      {task.title}
                    </Link>
                    <span className="flex gap-3 text-xs text-slate-500">
                      {task.due && (
                        <span className={task.overdue ? 'text-red-600 font-medium' : ''}>
                          {formatDateTime(task.due, lang, tz)}
                        </span>
                      )}
                      <span>{t(`tasks.kanban.${task.status}`)}</span>
                      {note(incident.id)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Section>

          {!refreshing && missing.length > 0 && !navigator.onLine && (
            <p role="status" className="text-sm text-amber-700">
              {t('home.notOnDevice', { names: missing.map((i) => i.name).join(', ') })}
            </p>
          )}
        </>
      )}
    </div>
  );
}
