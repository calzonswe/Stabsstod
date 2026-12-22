import { useEffect, useState } from 'react';
import { formatDateTime, useDisplayTimeZone } from '../time.js';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext.js';
import { incidentLanding, opensOverview } from '../incidentLanding.js';
import { ErrorNotice } from '../components/ErrorNotice.js';

async function api(path: string, init?: RequestInit) {
  const res = await fetch(path, { credentials: 'include', ...init });
  if (!res.ok) {
    throw new Error(`API ${path} failed: ${res.status}`);
  }
  return res.json();
}

type IncidentRow = {
  id: string;
  name: string;
  type: string | null;
  startedAt: string | null;
  status: string;
  createdAt: string;
  role: string;
};

export default function Incidents() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const lang = i18n.language === 'en' ? 'en' : 'sv';
  const tz = useDisplayTimeZone();
  const [incidents, setIncidents] = useState<IncidentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    void loadIncidents();
  }, []);

  async function loadIncidents() {
    try {
      setError('');
      const data = await api('/api/incidents');
      setIncidents(data.incidents);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'failed to load incidents');
    } finally {
      setLoading(false);
    }
  }

  if (loading) {
    return <div className="text-center py-10">{t('incidents.loading')}</div>;
  }

  if (error) {
    return (
      <div className="max-w-md mx-auto py-20 text-center">
        <ErrorNotice message={error} onRetry={() => void loadIncidents()} />
      </div>
    );
  }

  const statusBadge = (status: string) => {
    switch (status) {
      case 'active':
        return 'bg-green-100 text-green-700';
      case 'winding_down':
        return 'bg-amber-100 text-amber-700';
      case 'closed':
        return 'bg-slate-100 text-slate-700';
      default:
        return 'bg-slate-100 text-slate-700';
    }
  };

  return (
    <div className="max-w-4xl mx-auto px-4 py-6 space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('incidents.title')}</h1>
          <p className="text-slate-600">{t('incidents.subtitle')}</p>
        </div>
        {user?.role === 'admin' && (
          <Link
            to="/incidents/create"
            className="px-4 py-2 bg-indigo-600 text-white rounded hover:bg-indigo-700 transition-colors"
          >
            {t('incidents.create')}
          </Link>
        )}
      </div>

      {error && <ErrorNotice message={error} onRetry={() => void loadIncidents()} />}

      <div className="bg-white border border-slate-200 rounded-lg shadow-sm overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200">
              <th scope="col" className="px-4 py-3 text-sm font-semibold text-slate-600">
                {t('incidents.col.name')}
              </th>
              <th scope="col" className="px-4 py-3 text-sm font-semibold text-slate-600">
                {t('incidents.col.type')}
              </th>
              <th scope="col" className="px-4 py-3 text-sm font-semibold text-slate-600">
                {t('incidents.col.status')}
              </th>
              <th scope="col" className="px-4 py-3 text-sm font-semibold text-slate-600">
                {t('incidents.col.started')}
              </th>
              <th scope="col" className="px-4 py-3 text-sm font-semibold text-slate-600">
                {t('incidents.col.role')}
              </th>
              <th scope="col" className="px-4 py-3 text-sm font-semibold text-slate-600">
                {t('incidents.col.actions')}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {incidents.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                  {t('incidents.empty')}
                </td>
              </tr>
            ) : (
              incidents.map((inc) => (
                <tr key={inc.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3 text-sm font-medium text-slate-900">{inc.name}</td>
                  <td className="px-4 py-3 text-sm text-slate-600">
                    {inc.type || t('incidents.col.unspecified')}
                  </td>
                  <td className="px-4 py-3 text-sm">
                    <span
                      className={`px-2 py-1 rounded-full text-xs font-semibold ${statusBadge(inc.status)}`}
                    >
                      {t(`incidents.status.${inc.status}`, { defaultValue: inc.status })}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-sm text-slate-600">
                    {inc.startedAt
                      ? formatDateTime(inc.startedAt, lang, tz)
                      : t('incidents.col.unspecified')}
                  </td>
                  <td className="px-4 py-3 text-sm text-slate-600">{t(`shifts.role.${inc.role}`, { defaultValue: inc.role })}</td>
                  <td className="px-4 py-3 text-sm">
                    <div className="flex gap-3">
                      <Link
                        to={incidentLanding(inc.id, inc.role)}
                        className="text-sm text-indigo-600 hover:text-indigo-700"
                      >
                        {t(
                          opensOverview(inc.role)
                            ? 'incidents.header.overview'
                            : 'incidents.header.myFunctionLink',
                        )}
                      </Link>
                      <Link
                        to={`/incidents/${inc.id}?tab=situation`}
                        className="text-sm text-indigo-600 hover:text-indigo-700"
                      >
                        {t('incidents.col.workspace')}
                      </Link>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
