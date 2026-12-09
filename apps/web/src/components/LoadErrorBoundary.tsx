import { Component, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

// Shown when a lazily loaded chunk fails to load (offline with an uncached
// chunk, or a stale tab after an update).
export function LoadErrorNotice() {
  const { t } = useTranslation();
  return (
    <div role="alert" className="p-6 text-center">
      <p className="text-slate-700">{t('common.loadError')}</p>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="mt-3 px-3 py-1.5 text-sm border border-slate-300 rounded hover:bg-slate-50"
      >
        {t('common.reload')}
      </button>
    </div>
  );
}

export class LoadErrorBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch(error: unknown) {
    console.error('[load] a part of the app failed to load:', error);
  }
  override render() {
    return this.state.failed ? <LoadErrorNotice /> : this.props.children;
  }
}
