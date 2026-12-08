// B13: header indicator, across all incidents on this device.
//   Offline → the offline banner, plus the unsynced count when > 0.
//   Online with unsynced changes → the count.
//   Sync problems (changes the server rejected; they stay on this device
//   until retried from the incident's badge) → always shown, in red, so
//   stranded data is visible without opening every incident.
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

export function GlobalSyncIndicator({
  isOnline,
  pendingTotal,
  problemTotal = 0,
}: {
  isOnline: boolean;
  pendingTotal: number;
  problemTotal?: number;
}) {
  const { t } = useTranslation();
  if (isOnline && pendingTotal === 0 && problemTotal === 0) return null;
  const parts: ReactNode[] = [];
  if (pendingTotal > 0) {
    parts.push(
      <span key="pending" data-testid="pending-total">
        {t('sync.pendingTotal', { count: pendingTotal })}
      </span>,
    );
  }
  if (problemTotal > 0) {
    parts.push(
      <span key="problems" data-testid="problem-total" className="text-red-700 font-medium">
        {t('sync.problemTotal', { count: problemTotal })}
      </span>,
    );
  }
  const withDots = parts.flatMap((p, i) =>
    i === 0
      ? [p]
      : [
          <span key={`dot-${i}`} aria-hidden="true">
            ·
          </span>,
          p,
        ],
  );
  if (!isOnline) {
    return (
      <span className="flex items-center gap-1 px-2 py-1 bg-amber-100 text-amber-800 text-xs rounded border border-amber-200">
        <span className="w-1.5 h-1.5 bg-amber-500 rounded-full animate-pulse"></span>
        <span>{t('sync.offlineBanner')}</span>
        {withDots.length > 0 && <span aria-hidden="true">·</span>}
        {withDots}
      </span>
    );
  }
  return (
    <span className="flex items-center gap-1 px-2 py-1 bg-slate-100 text-slate-700 text-xs rounded border border-slate-200">
      {withDots}
    </span>
  );
}
