import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ChangePasswordError, useAuth } from '../contexts/AuthContext.js';
import { PasswordErrors } from '../components/PasswordErrors.js';
import { passwordRuleTexts } from '../passwordRules.js';

function PasswordField({
  label,
  hint,
  autoComplete,
  value,
  onChange,
}: {
  label: string;
  hint?: string;
  autoComplete: 'current-password' | 'new-password';
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-slate-700 mb-1">
        {label}
      </label>
      <input
        id={id}
        type="password"
        autoComplete={autoComplete}
        aria-describedby={hint ? `${id}-hint` : undefined}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        required
        className="w-full px-3 py-2 border border-slate-300 rounded focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none"
      />
      {hint && (
        <p id={`${id}-hint`} className="mt-1 text-xs text-slate-500">
          {hint}
        </p>
      )}
    </div>
  );
}

export default function ChangePassword() {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [repeated, setRepeated] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const { t } = useTranslation();
  const { changePassword, user } = useAuth();
  const navigate = useNavigate();
  const forced = user?.mustChangePassword === true;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (newPassword !== repeated) {
      setErrors([t('auth.changePassword.mismatch')]);
      return;
    }
    setErrors([]);
    setSubmitting(true);
    try {
      await changePassword(currentPassword, newPassword);
      navigate(forced ? '/' : '/account');
    } catch (err) {
      const refused = err instanceof ChangePasswordError ? err : null;
      const rules = passwordRuleTexts(refused?.body, t);
      if (rules.length > 0) setErrors(rules);
      else if (refused?.status === 401) setErrors([t('auth.changePassword.wrongCurrent')]);
      else setErrors([t('auth.changePassword.failed')]);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50">
      <div className="max-w-md w-full bg-white p-6 rounded-lg shadow border border-slate-200">
        <div className="mb-6">
          <h1 className="text-2xl font-bold text-slate-900">{t('auth.changePassword.title')}</h1>
          <p className="text-slate-600">
            {user?.username ? t('auth.changePassword.for', { user: user.username }) : ''}
          </p>
        </div>
        <form onSubmit={handleSubmit} className="space-y-4">
          <PasswordField
            label={t('auth.changePassword.current')}
            autoComplete="current-password"
            value={currentPassword}
            onChange={setCurrentPassword}
          />
          <PasswordField
            label={t('auth.changePassword.new')}
            hint={t('auth.passwordHint')}
            autoComplete="new-password"
            value={newPassword}
            onChange={setNewPassword}
          />
          <PasswordField
            label={t('auth.changePassword.repeat')}
            autoComplete="new-password"
            value={repeated}
            onChange={setRepeated}
          />
          <PasswordErrors lines={errors} />
          <button
            type="submit"
            disabled={submitting}
            className="w-full px-4 py-2 bg-indigo-600 text-white rounded disabled:bg-indigo-200 hover:bg-indigo-700 disabled:cursor-not-allowed transition-colors"
          >
            {submitting ? t('auth.changePassword.updating') : t('auth.changePassword.update')}
          </button>
          {user && !forced && (
            <Link
              to="/account"
              className="block text-center text-sm text-indigo-600 hover:text-indigo-700"
            >
              {t('auth.changePassword.cancel')}
            </Link>
          )}
        </form>
      </div>
    </div>
  );
}
