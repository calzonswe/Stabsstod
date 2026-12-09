import { useTranslation } from 'react-i18next';

// Shown while a lazily loaded page or the map chunk is fetched (from the
// offline cache when offline).
export function PageLoading() {
  const { t } = useTranslation();
  return (
    <p className="p-6 text-sm text-slate-600" role="status">
      {t('common.loading')}
    </p>
  );
}
