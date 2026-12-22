import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../contexts/AuthContext.js';
import { Dialog } from '../components/Dialog.js';
import { ErrorNotice } from '../components/ErrorNotice.js';
import { PasswordErrors } from '../components/PasswordErrors.js';
import { passwordRuleTexts } from '../passwordRules.js';

type UserRow = {
  id: string;
  username: string;
  display_name: string | null;
  role: string;
  disabled: boolean;
  preferred_language: string;
  must_change_password: boolean;
  created_at: string;
};

/** The new account was refused; the lines say why. */
class CreateRefused extends Error {
  constructor(readonly lines: string[]) {
    super(lines.join(' '));
  }
}

async function api(path: string, init?: RequestInit) {
  const res = await fetch(path, { credentials: 'include', ...init });
  if (!res.ok) {
    throw new Error(`API ${path} failed: ${res.status}`);
  }
  return res.json();
}

const ACTION =
  'text-xs border border-slate-300 px-2 py-1 rounded hover:bg-slate-100 text-slate-700 disabled:opacity-50 disabled:cursor-not-allowed';

const FIELD =
  'w-full px-3 py-2 border border-slate-300 rounded focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none bg-white disabled:bg-slate-100';

function EditUserDialog({
  user,
  isSelf,
  onClose,
  onSaved,
}: {
  user: UserRow;
  isSelf: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const [displayName, setDisplayName] = useState(user.display_name ?? '');
  const [role, setRole] = useState(user.role);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setFailed(false);
    try {
      await api(`/api/admin/users/${user.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName: displayName.trim(), role }),
      });
      onSaved();
    } catch {
      setFailed(true);
      setSaving(false);
    }
  }

  return (
    <Dialog title={t('users.edit.title', { username: user.username })} onClose={onClose}>
      <form onSubmit={(e) => void save(e)} className="space-y-3">
        <div>
          <label htmlFor="edit-name" className="block text-sm font-medium text-slate-700 mb-1">
            {t('users.create.displayName')}
          </label>
          <input
            id="edit-name"
            type="text"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            className={FIELD}
          />
        </div>
        <div>
          <label htmlFor="edit-role" className="block text-sm font-medium text-slate-700 mb-1">
            {t('users.create.role')}
          </label>
          <select
            id="edit-role"
            value={role}
            onChange={(e) => setRole(e.target.value)}
            disabled={isSelf}
            className={FIELD}
          >
            <option value="user">{t('users.create.roleUser')}</option>
            <option value="admin">{t('users.create.roleAdmin')}</option>
          </select>
          {isSelf && <p className="mt-1 text-xs text-slate-500">{t('users.edit.ownRole')}</p>}
        </div>
        {failed && (
          <p role="alert" className="text-sm text-red-600">
            {t('users.edit.failed')}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 text-sm border border-slate-300 rounded hover:bg-slate-50"
          >
            {t('users.reset.cancel')}
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-3 py-1.5 text-sm bg-indigo-600 text-white rounded hover:bg-indigo-700 disabled:opacity-50"
          >
            {t('users.edit.save')}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

export default function Users() {
  const { t } = useTranslation();
  const { user: me } = useAuth();
  const [users, setUsers] = useState<UserRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Create user form state
  const [newUsername, setNewUsername] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newRole, setNewRole] = useState('user');
  const [creating, setCreating] = useState(false);
  const [createErrors, setCreateErrors] = useState<string[]>([]);
  const [editFor, setEditFor] = useState<UserRow | null>(null);
  const [disableFor, setDisableFor] = useState<UserRow | null>(null);
  const [resetFor, setResetFor] = useState<UserRow | null>(null);
  const [resetting, setResetting] = useState(false);
  const [tempResult, setTempResult] = useState<{ username: string; password: string } | null>(null);

  useEffect(() => {
    void loadUsers();
  }, []);

  async function loadUsers() {
    try {
      setError('');
      const data = await api('/api/admin/users');
      setUsers(data.users);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'failed to load users');
    } finally {
      setLoading(false);
    }
  }

  async function handleCreate(event: FormEvent) {
    event.preventDefault();
    setCreateErrors([]);
    setCreating(true);
    try {
      const res = await fetch('/api/admin/users', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: newUsername,
          password: newPassword,
          displayName: newDisplayName || undefined,
          role: newRole,
        }),
      });
      if (!res.ok) {
        const rules = passwordRuleTexts(await res.json().catch(() => null), t);
        if (rules.length > 0) throw new CreateRefused(rules);
        throw new CreateRefused([
          t(res.status === 409 ? 'users.create.usernameTaken' : 'users.create.failed'),
        ]);
      }
      setNewUsername('');
      setNewPassword('');
      setNewDisplayName('');
      setNewRole('user');
      await loadUsers();
    } catch (err) {
      setCreateErrors(err instanceof CreateRefused ? err.lines : [t('users.create.failed')]);
    } finally {
      setCreating(false);
    }
  }

  async function toggleDisabled(id: string, disabled: boolean) {
    try {
      await api(`/api/admin/users/${id}/disable`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ disabled: !disabled }),
      });
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'toggle failed');
    }
  }

  async function doResetPassword(user: UserRow) {
    setResetting(true);
    try {
      const data = await api(`/api/admin/users/${user.id}/reset-password`, {
        method: 'POST',
      });
      setTempResult({ username: user.username, password: data.tempPassword });
      setResetFor(null);
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'reset failed');
    } finally {
      setResetting(false);
    }
  }

  if (loading) {
    return <div className="text-center py-10">{t('users.loading')}</div>;
  }

  return (
    <div className="max-w-4xl mx-auto px-4 py-6 space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('users.title')}</h1>
          <p className="text-slate-600">{t('users.subtitle')}</p>
        </div>
      </div>

      {error && <ErrorNotice message={error} onRetry={() => void loadUsers()} />}

      <div className="bg-white border border-slate-200 rounded-lg shadow-sm overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200">
              <th scope="col" className="px-4 py-3 text-sm font-semibold text-slate-600">
                {t('users.col.username')}
              </th>
              <th scope="col" className="px-4 py-3 text-sm font-semibold text-slate-600">
                {t('users.col.displayName')}
              </th>
              <th scope="col" className="px-4 py-3 text-sm font-semibold text-slate-600">
                {t('users.col.role')}
              </th>
              <th scope="col" className="px-4 py-3 text-sm font-semibold text-slate-600">
                {t('users.col.status')}
              </th>
              <th scope="col" className="px-4 py-3 text-sm font-semibold text-slate-600">
                {t('users.col.actions')}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {users.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                  {t('users.empty')}
                </td>
              </tr>
            ) : (
              users.map((u) => (
              <tr key={u.id} className="hover:bg-slate-50">
                <td className="px-4 py-3 text-sm text-slate-900 font-medium">{u.username}</td>
                <td className="px-4 py-3 text-sm text-slate-600">
                  {u.display_name || t('users.col.noDisplayName')}
                </td>
                <td className="px-4 py-3 text-sm text-slate-600">
                  <span
                    className={`px-2 py-1 rounded-full text-xs font-semibold ${
                      u.role === 'admin'
                        ? 'bg-indigo-100 text-indigo-700'
                        : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    {u.role === 'admin' ? t('users.create.roleAdmin') : t('users.create.roleUser')}
                  </span>
                </td>
                <td className="px-4 py-3 text-sm">
                  <span className={u.disabled ? 'text-red-600' : 'text-green-700'}>
                    {u.disabled ? t('users.col.disabled') : t('users.col.active')}
                  </span>
                </td>
                <td className="px-4 py-3 text-sm">
                  <div className="flex flex-wrap gap-2">
                    <button onClick={() => setEditFor(u)} className={ACTION}>
                      {t('users.col.edit')}
                    </button>
                    {!u.disabled && (
                      <button onClick={() => setResetFor(u)} className={ACTION}>
                        {t('users.col.resetPassword')}
                      </button>
                    )}
                    <button
                      onClick={() =>
                        u.disabled ? void toggleDisabled(u.id, true) : setDisableFor(u)
                      }
                      disabled={!u.disabled && u.id === me?.id}
                      title={
                        !u.disabled && u.id === me?.id ? t('users.disable.notSelf') : undefined
                      }
                      className={ACTION}
                    >
                      {u.disabled ? t('users.col.enable') : t('users.col.disable')}
                    </button>
                  </div>
                </td>
              </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg shadow-sm p-6">
        <h2 className="text-lg font-semibold text-slate-900 mb-4">{t('users.create.title')}</h2>
        <form onSubmit={handleCreate} className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <div className="col-span-1 md:col-span-2">
            <label className="block text-sm font-medium text-slate-700 mb-1">
              {t('users.create.username')}
            </label>
            <input
              type="text"
              value={newUsername}
              onChange={(e) => setNewUsername(e.target.value)}
              required
              className="w-full px-3 py-2 border border-slate-300 rounded focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none"
            />
          </div>
          <div className="col-span-1 md:col-span-2">
            <label className="block text-sm font-medium text-slate-700 mb-1">
              {t('users.create.password')}
            </label>
            <input
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              required
              className="w-full px-3 py-2 border border-slate-300 rounded focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none"
            />
            <p className="mt-1 text-xs text-slate-500">{t('auth.passwordHint')}</p>
          </div>
          <div className="col-span-1 md:col-span-2">
            <label className="block text-sm font-medium text-slate-700 mb-1">
              {t('users.create.displayName')}
            </label>
            <input
              type="text"
              value={newDisplayName}
              onChange={(e) => setNewDisplayName(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none"
            />
          </div>
          <div className="col-span-1 md:col-span-2">
            <label className="block text-sm font-medium text-slate-700 mb-1">
              {t('users.create.role')}
            </label>
            <select
              value={newRole}
              onChange={(e) => setNewRole(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none bg-white"
            >
              <option value="user">{t('users.create.roleUser')}</option>
              <option value="admin">{t('users.create.roleAdmin')}</option>
            </select>
          </div>
          <div className="col-span-1 md:col-span-4">
            <PasswordErrors lines={createErrors} />
            <button
              type="submit"
              disabled={creating}
              className="px-4 py-2 bg-indigo-600 text-white rounded disabled:bg-indigo-200 hover:bg-indigo-700 disabled:cursor-not-allowed transition-colors"
            >
              {creating ? t('users.create.creating') : t('users.create.create')}
            </button>
          </div>
        </form>
      </div>

      {editFor && (
        <EditUserDialog
          user={editFor}
          isSelf={editFor.id === me?.id}
          onClose={() => setEditFor(null)}
          onSaved={() => {
            setEditFor(null);
            void loadUsers();
          }}
        />
      )}

      {/* Deactivate confirm dialog */}
      {disableFor && (
        <Dialog title={t('users.disable.confirmTitle')} onClose={() => setDisableFor(null)}>
          <div className="space-y-3">
            <p className="text-sm text-slate-600">
              {t('users.disable.confirm', { username: disableFor.username })}
            </p>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setDisableFor(null)}
                className="px-3 py-1.5 text-sm border border-slate-300 rounded hover:bg-slate-50"
              >
                {t('users.reset.cancel')}
              </button>
              <button
                onClick={() => {
                  setDisableFor(null);
                  void toggleDisabled(disableFor.id, false);
                }}
                className="px-3 py-1.5 text-sm bg-red-600 text-white rounded hover:bg-red-700"
              >
                {t('users.col.disable')}
              </button>
            </div>
          </div>
        </Dialog>
      )}

      {/* Reset password confirm dialog */}
      {resetFor && (
        <Dialog title={t('users.reset.confirmTitle')} onClose={() => setResetFor(null)}>
          <div className="space-y-3">
            <p className="text-sm text-slate-600">
              {t('users.reset.confirm', { username: resetFor.username })}
            </p>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setResetFor(null)}
                className="px-3 py-1.5 text-sm border border-slate-300 rounded hover:bg-slate-50"
              >
                {t('users.reset.cancel')}
              </button>
              <button
                onClick={() => void doResetPassword(resetFor)}
                disabled={resetting}
                className="px-3 py-1.5 text-sm bg-red-600 text-white rounded hover:bg-red-700 disabled:opacity-50"
              >
                {t('users.reset.reset')}
              </button>
            </div>
          </div>
        </Dialog>
      )}

      {/* Temporary password result dialog */}
      {tempResult && (
        <Dialog title={t('users.reset.tempTitle')} onClose={() => setTempResult(null)}>
          <div className="space-y-3">
            <p className="text-sm text-slate-600">
              {t('users.reset.temp', { password: tempResult.password })}
            </p>
            <code className="block rounded bg-slate-50 border border-slate-200 px-3 py-2 text-sm font-mono break-all">
              {tempResult.password}
            </code>
            <div className="flex justify-end">
              <button
                onClick={() => setTempResult(null)}
                className="px-3 py-1.5 text-sm bg-indigo-600 text-white rounded hover:bg-indigo-700"
              >
                {t('common.close')}
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
}
