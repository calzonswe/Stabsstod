import { useEffect, useState } from 'react';
import { fromDateTimeLocal, toDateTimeLocal, useDisplayTimeZone } from '../time.js';
import type { FormEvent as ReactFormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../contexts/AuthContext.js';
import { useNavigate } from 'react-router-dom';
import type { IncidentRole } from '@stabsstod/shared';
import { loadActiveUsers, type PickableUser } from '../users.js';
import { Forbidden } from '../components/Forbidden.js';
import MemberEditor from './MemberEditor.js';

async function api(path: string, init?: RequestInit) {
  const res = await fetch(path, { credentials: 'include', ...init });
  if (!res.ok) {
    throw new Error(`API ${path} failed: ${res.status}`);
  }
  return res.json();
}

type Preset = {
  id: string;
  name: string;
  functionCount: number;
  functions: string[];
};

export default function CreateIncident() {
  const { t } = useTranslation();
  const tz = useDisplayTimeZone();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [presets, setPresets] = useState<Preset[]>([]);
  const [selectedPreset, setSelectedPreset] = useState<string>('small');
  const [name, setName] = useState('');
  const [type, setType] = useState('storm');
  const [startedAt, setStartedAt] = useState('');
  const [status, setStatus] = useState('active');
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  // B5: members named at creation. Functions are chosen by name: they get
  // their ids when the server creates them from the preset.
  const [users, setUsers] = useState<PickableUser[]>([]);
  const [chosen, setChosen] = useState<
    { userId: string; role: IncidentRole; functionNames: string[] }[]
  >([]);
  const [addingMember, setAddingMember] = useState(false);
  const presetFunctions = presets.find((p) => p.id === selectedPreset)?.functions ?? [];
  // Switching to a smaller preset leaves chosen functions that it lacks.
  const inPreset = (names: string[]) => names.filter((n) => presetFunctions.includes(n));

  useEffect(() => {
    void loadPresets();
    // Default startedAt to now in ISO format (local datetime input).
    setStartedAt(toDateTimeLocal(new Date().toISOString(), tz));
  }, []);

  useEffect(() => {
    if (user?.role !== 'admin') return;
    loadActiveUsers()
      .then(setUsers)
      .catch(() => setError(t('members.usersLoadFailed')));
  }, [user?.role]);

  async function loadPresets() {
    try {
      const data = await api('/api/presets');
      setPresets(data.presets);
      if (data.presets.length > 0) {
        setSelectedPreset(data.presets[0].id);
      }
    } catch (err) {
      console.error('Could not load the function presets:', err);
      setError(t('incidents.form.presetsFailed'));
    } finally {
      setLoading(false);
    }
  }

  async function handleSubmit(event: ReactFormEvent) {
    event.preventDefault();
    setError('');
    setCreating(true);
    try {
      await api('/api/incidents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          type,
          startedAt: fromDateTimeLocal(startedAt, tz),
          status,
          presetId: selectedPreset,
          members: chosen.map((m) => ({ ...m, functionNames: inPreset(m.functionNames) })),
        }),
      });
      navigate('/incidents');
    } catch (err) {
      console.error('Could not create the incident:', err);
      setError(t('incidents.form.createFailed'));
    } finally {
      setCreating(false);
    }
  }

  if (loading) {
    return <div className="text-center py-10">{t('incidents.loading')}</div>;
  }

  const isAdmin = user?.role === 'admin';
  if (!isAdmin) {
    return <Forbidden />;
  }

  return (
    <div className="max-w-2xl mx-auto py-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">{t('incidents.createTitle')}</h1>
        <p className="text-slate-600">{t('incidents.createSubtitle')}</p>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg shadow-sm p-6">
        <form onSubmit={handleSubmit} className="space-y-5">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">
              {t('incidents.form.name')}
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              className="w-full px-3 py-2 border border-slate-300 rounded focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                {t('incidents.form.type')}
              </label>
              <input
                type="text"
                value={type}
                onChange={(e) => setType(e.target.value)}
                placeholder={t('incidents.form.typePlaceholder')}
                className="w-full px-3 py-2 border border-slate-300 rounded focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                {t('incidents.form.status')}
              </label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none bg-white"
              >
                <option value="active">{t('incidents.status.active')}</option>
                <option value="winding_down">{t('incidents.status.winding_down')}</option>
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                {t('incidents.form.startedAt')}
              </label>
              <input
                type="datetime-local"
                value={startedAt}
                onChange={(e) => setStartedAt(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">
              {t('incidents.form.preset')}
            </label>
            <div className="border border-slate-200 rounded p-3 space-y-3">
              {presets.map((p) => (
                <label key={p.id} className="flex items-center gap-3 cursor-pointer">
                  <input
                    type="radio"
                    checked={selectedPreset === p.id}
                    onChange={() => setSelectedPreset(p.id)}
                    className="text-indigo-600 focus:ring-indigo-500"
                  />
                  <div>
                    <div className="text-sm font-medium text-slate-900">
                      {t(`incidents.preset.${p.id}`, { defaultValue: p.name })} ({p.functionCount}{' '}
                      {t('incidents.form.functions')})
                    </div>
                    <div className="text-xs text-slate-500">
                      {t('incidents.form.copiedIntoStaffFunctions')}
                    </div>
                  </div>
                </label>
              ))}
            </div>
          </div>

          <div>
            <h2 className="block text-sm font-medium text-slate-700 mb-1">
              {t('members.createSection')}
            </h2>
            <p className="text-xs text-slate-500 mb-2">{t('members.createHint')}</p>
            <ul className="space-y-1 mb-2">
              {chosen.map((m) => {
                const u = users.find((x) => x.id === m.userId);
                return (
                  <li key={m.userId} className="flex items-center gap-3 text-sm text-slate-800">
                    <span>
                      {u?.displayName || u?.username || m.userId} — {t(`shifts.role.${m.role}`)}
                      {inPreset(m.functionNames).length > 0 &&
                        ` · ${inPreset(m.functionNames).join(', ')}`}
                    </span>
                    <button
                      type="button"
                      onClick={() => setChosen((c) => c.filter((x) => x.userId !== m.userId))}
                      className="text-red-600 hover:underline"
                    >
                      {t('members.remove')}
                    </button>
                  </li>
                );
              })}
            </ul>
            {addingMember ? (
              <div className="border border-slate-200 rounded p-3">
                <MemberEditor
                  users={users.filter((u) => !chosen.some((c) => c.userId === u.id))}
                  functions={presetFunctions.map((n) => ({ id: n, name: n }))}
                  onSave={async (v) => {
                    setChosen((c) => [
                      ...c,
                      { userId: v.userId, role: v.role, functionNames: v.functionIds },
                    ]);
                    setAddingMember(false);
                  }}
                  onCancel={() => setAddingMember(false)}
                />
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setAddingMember(true)}
                className="px-3 py-1.5 border border-slate-300 rounded text-slate-700 hover:bg-slate-50"
              >
                {t('members.add')}
              </button>
            )}
          </div>

          {error && (
            <p
              role="alert"
              className="rounded bg-red-50 p-4 text-sm text-red-700 border border-red-100"
            >
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={creating || !name}
            className="px-4 py-2 bg-indigo-600 text-white rounded disabled:bg-indigo-200 hover:bg-indigo-700 disabled:cursor-not-allowed transition-colors"
          >
            {creating ? t('incidents.form.creating') : t('incidents.form.create')}
          </button>
        </form>
      </div>
    </div>
  );
}
