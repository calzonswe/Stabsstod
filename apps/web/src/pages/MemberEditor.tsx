// B5: edit one incident member — user, role and staff functions.
import { useState } from 'react';
import type { FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { IncidentRole } from '@stabsstod/shared';

export interface MemberEditorProps {
  users: { id: string; username: string; displayName: string | null }[];
  functions: { id: string; name: string }[];
  initial?: { userId: string; role: IncidentRole; functionIds: string[] };
  onSave: (v: { userId: string; role: IncidentRole; functionIds: string[] }) => Promise<void>;
  onCancel: () => void;
  /** Hide the function checkboxes (the create form: functions don't exist yet). */
  hideFunctions?: boolean;
}

export const INCIDENT_ROLES: IncidentRole[] = [
  'chief_of_staff',
  'deputy_chief',
  'function_lead',
  'staff_member',
  'decision_maker',
  'observer',
];

const INPUT =
  'w-full px-3 py-2 border border-slate-300 rounded focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none bg-white disabled:bg-slate-100';

export default function MemberEditor({
  users,
  functions,
  initial,
  onSave,
  onCancel,
  hideFunctions = false,
}: MemberEditorProps) {
  const { t } = useTranslation();
  const [userId, setUserId] = useState(initial?.userId ?? users[0]?.id ?? '');
  const [role, setRole] = useState<IncidentRole>(initial?.role ?? 'staff_member');
  const [functionIds, setFunctionIds] = useState<string[]>(initial?.functionIds ?? []);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const functionsDisabled = role === 'observer';

  function toggle(id: string) {
    setFunctionIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!userId) return;
    setSaving(true);
    setError('');
    try {
      await onSave({
        userId,
        role,
        functionIds: functionsDisabled || hideFunctions ? [] : functions.filter((f) => functionIds.includes(f.id)).map((f) => f.id),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : t('members.saveFailed'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <label htmlFor="member-user" className="block text-sm font-medium text-slate-700 mb-1">
            {t('members.user')}
          </label>
          <select
            id="member-user"
            value={userId}
            disabled={initial !== undefined}
            onChange={(e) => setUserId(e.target.value)}
            className={INPUT}
          >
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.displayName ? `${u.displayName} (${u.username})` : u.username}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="member-role" className="block text-sm font-medium text-slate-700 mb-1">
            {t('members.role')}
          </label>
          <select
            id="member-role"
            value={role}
            onChange={(e) => setRole(e.target.value as IncidentRole)}
            className={INPUT}
          >
            {INCIDENT_ROLES.map((r) => (
              <option key={r} value={r}>
                {t(`shifts.role.${r}`)}
              </option>
            ))}
          </select>
        </div>
      </div>

      {!hideFunctions && (
        <fieldset>
          <legend className="block text-sm font-medium text-slate-700 mb-1">
            {t('members.functions')}
          </legend>
          {functionsDisabled && (
            <p className="text-xs text-slate-500 mb-2">{t('members.observerNoFunctions')}</p>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {functions.map((f) => (
              <label key={f.id} className="flex items-center gap-2 text-sm text-slate-800">
                <input
                  type="checkbox"
                  checked={!functionsDisabled && functionIds.includes(f.id)}
                  disabled={functionsDisabled}
                  onChange={() => toggle(f.id)}
                />
                {f.name}
              </label>
            ))}
          </div>
        </fieldset>
      )}

      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}

      <div className="flex gap-3">
        <button
          type="submit"
          disabled={saving || !userId}
          className="px-4 py-2 bg-indigo-600 text-white rounded hover:bg-indigo-700 disabled:bg-indigo-200"
        >
          {t('members.save')}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="px-4 py-2 border border-slate-300 rounded text-slate-700 hover:bg-slate-50"
        >
          {t('members.cancel')}
        </button>
      </div>
    </form>
  );
}
