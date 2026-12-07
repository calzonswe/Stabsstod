// B3: real sync status for the incident header, plus a "Sync problems" panel
// listing records the server rejected (they stay on this device).
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { OutboxEntry } from '../localStore.js';
import { useIncidentSync } from './IncidentSyncProvider.js';

const DOT: Record<string, string> = {
  synced: 'bg-green-500',
  syncing: 'bg-amber-500',
  offline: 'bg-slate-400',
  problems: 'bg-red-500',
  error: 'bg-red-500',
};

export function SyncStatusBadge() {
  const { t } = useTranslation();
  const { store, status, retryRejected } = useIncidentSync();
  const [open, setOpen] = useState(false);
  const [rejected, setRejected] = useState<OutboxEntry[]>([]);

  // Reload the rejected entries whenever the engine reports a new status.
  useEffect(() => {
    if (status.problemCount === 0) {
      setRejected([]);
      return;
    }
    let cancelled = false;
    store
      .getOutbox()
      .then((all) => {
        if (!cancelled) setRejected(all.filter((e) => e.status === 'rejected'));
      })
      .catch((err: unknown) => console.error('Could not read sync problems:', err));
    return () => {
      cancelled = true;
    };
  }, [store, status]);

  const showProblems = status.state === 'problems' || status.problemCount > 0;
  let label: string;
  if (showProblems) label = t('sync.problems', { count: status.problemCount });
  else if (status.state === 'offline') label = t('sync.offline', { count: status.pendingCount });
  else if (status.state === 'error') label = t('sync.error', { count: status.pendingCount });
  else if (status.pendingCount > 0 || status.state === 'syncing')
    label = t('sync.pending', { count: status.pendingCount });
  else label = t('sync.synced');

  const dot = showProblems ? DOT.problems : (DOT[status.state] ?? DOT.synced);

  return (
    <div className="relative">
      {showProblems ? (
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className="flex items-center gap-2 text-red-700 font-medium"
        >
          <span data-testid="sync-dot" className={`w-2 h-2 rounded-full ${dot}`}></span>
          <span>{label}</span>
        </button>
      ) : (
        <div className="flex items-center gap-2 text-slate-600" role="status">
          <span data-testid="sync-dot" className={`w-2 h-2 rounded-full ${dot}`}></span>
          <span>{label}</span>
        </div>
      )}
      {open && showProblems && (
        <div className="absolute right-0 z-20 mt-2 w-80 rounded border border-slate-200 bg-white p-3 shadow-lg text-left">
          <h2 className="font-semibold text-slate-900">{t('sync.problems.title')}</h2>
          <p className="text-xs text-slate-500 mb-2">{t('sync.problems.explain')}</p>
          <ul className="space-y-1 max-h-60 overflow-y-auto">
            {rejected.map((e) => (
              <li key={e.id} className="rounded bg-red-50 p-2 text-xs">
                <span className="font-medium text-slate-900">{e.record.entityType}</span>
                <br />
                <span className="text-red-700">{e.reason}</span>
              </li>
            ))}
          </ul>
          <button
            type="button"
            onClick={() => void retryRejected()}
            className="mt-2 px-3 py-1 rounded bg-indigo-600 text-white text-sm hover:bg-indigo-700"
          >
            {t('sync.retry')}
          </button>
        </div>
      )}
    </div>
  );
}
