// B6: shown when the server answers 401 (session expired). The user logs in
// again as the same user; nothing in the local outbox is touched, and the
// sync engine resumes once login succeeds (see IncidentSyncProvider).
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../contexts/AuthContext.js';
import { Dialog } from './Dialog.js';

export function ReloginDialog() {
  const { t } = useTranslation();
  const { user, login } = useAuth();
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (!user) return null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!user) return;
    setError('');
    setSubmitting(true);
    try {
      await login(user.username, password);
      setPassword('');
    } catch {
      setError(t('auth.login.failed'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    // The session is needed to sync, so the dialog cannot be dismissed: onClose is a no-op.
    <Dialog title={t('relogin.title')} onClose={() => undefined}>
      <form onSubmit={(e) => void submit(e)} className="space-y-4">
        <p className="text-sm text-slate-600">{t('relogin.explain')}</p>
        <div>
          <label
            htmlFor="relogin-username"
            className="block text-sm font-medium text-slate-700 mb-1"
          >
            {t('auth.login.username')}
          </label>
          <input
            id="relogin-username"
            type="text"
            value={user.username}
            readOnly
            className="w-full px-3 py-2 border border-slate-300 rounded bg-slate-50"
          />
        </div>
        <div>
          <label
            htmlFor="relogin-password"
            className="block text-sm font-medium text-slate-700 mb-1"
          >
            {t('auth.login.password')}
          </label>
          <input
            id="relogin-password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            autoComplete="current-password"
            className="w-full px-3 py-2 border border-slate-300 rounded"
          />
        </div>
        {error && (
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={submitting}
          className="px-4 py-2 bg-indigo-600 text-white rounded hover:bg-indigo-700 disabled:opacity-50"
        >
          {submitting ? t('auth.login.signingIn') : t('auth.login.signIn')}
        </button>
      </form>
    </Dialog>
  );
}
