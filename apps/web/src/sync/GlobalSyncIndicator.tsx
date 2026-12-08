// B13: header indicator. Offline → the offline banner, plus the number of
// changes on this device that are not yet synced (all incidents). Online
// with unsynced changes → just the count. Otherwise nothing.
import { useTranslation } from 'react-i18next';

export function GlobalSyncIndicator({
  isOnline,
  pendingTotal,
}: {
  isOnline: boolean;
  pendingTotal: number;
}) {
  const { t } = useTranslation();
  if (isOnline && pendingTotal === 0) return null;
  const count =
    pendingTotal > 0 ? (
      <span data-testid="pending-total">{t('sync.pendingTotal', { count: pendingTotal })}</span>
    ) : null;
  if (!isOnline) {
    return (
      <span className="flex items-center gap-1 px-2 py-1 bg-amber-100 text-amber-800 text-xs rounded border border-amber-200">
        <span className="w-1.5 h-1.5 bg-amber-500 rounded-full animate-pulse"></span>
        <span>{t('sync.offlineBanner')}</span>
        {count && <span aria-hidden="true">·</span>}
        {count}
      </span>
    );
  }
  return (
    <span className="px-2 py-1 bg-slate-100 text-slate-700 text-xs rounded border border-slate-200">
      {count}
    </span>
  );
}
