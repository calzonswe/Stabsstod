// Shown when a signed-in user opens a page only administrators may use.
import { useTranslation } from 'react-i18next';

export function Forbidden() {
  const { t } = useTranslation();
  return (
    <div className="max-w-md mx-auto py-20 text-center">
      <h1 className="text-2xl font-bold text-slate-900 mb-2">{t('auth.forbidden.title')}</h1>
      <p className="text-slate-600">{t('auth.forbidden.text')}</p>
    </div>
  );
}
