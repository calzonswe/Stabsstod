// Incident status control — D5 (plan.md M36: active → winding_down → closed)
//
// Shown on the closure-plan page. chief/deputy (or a system admin) may start
// the wind-down and close the incident; closing asks for confirmation since a
// closed incident is read-only. Only a system admin can reopen a closed
// incident (the API enforces the same rules: PATCH /api/incidents/:id/status).

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Dialog } from './Dialog.js';

type Status = 'active' | 'winding_down' | 'closed';

export interface IncidentStatusControlProps {
  incidentId: string;
  status: string;
  /** chief/deputy of this incident, or system admin. */
  canChange: boolean;
  isAdmin: boolean;
  onChanged: () => void;
}

export function IncidentStatusControl({
  incidentId,
  status,
  canChange,
  isAdmin,
  onChanged,
}: IncidentStatusControlProps) {
  const { t } = useTranslation();
  const [confirmClose, setConfirmClose] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function change(next: Status) {
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`/api/incidents/${incidentId}/status`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ status: next }),
      });
      if (!res.ok) throw new Error(`status change failed: ${res.status}`);
      setConfirmClose(false);
      onChanged();
    } catch (err) {
      console.error('IncidentStatusControl:', err);
      setError(t('incidentStatus.failed'));
    } finally {
      setBusy(false);
    }
  }

  const button =
    'px-3 py-1.5 text-sm border rounded disabled:opacity-50';
  return (
    <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-2">
      <h2 className="text-lg font-semibold text-slate-900">{t('incidentStatus.title')}</h2>
      <p className="text-sm text-slate-700" data-testid="incident-status">
        {t('incidentStatus.current', { status: t(`incidents.status.${status}`) })}
      </p>
      {canChange && (
        <div className="flex flex-wrap gap-2">
          {status === 'active' && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void change('winding_down')}
              className={`${button} border-amber-300 text-amber-800 hover:bg-amber-50`}
            >
              {t('incidentStatus.startWindDown')}
            </button>
          )}
          {status !== 'closed' && (
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirmClose(true)}
              className={`${button} border-red-300 text-red-700 hover:bg-red-50`}
            >
              {t('incidentStatus.close')}
            </button>
          )}
          {status === 'closed' && isAdmin && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void change('winding_down')}
              className={`${button} border-slate-300 text-slate-700 hover:bg-slate-50`}
            >
              {t('incidentStatus.reopen')}
            </button>
          )}
        </div>
      )}
      {error && <p className="text-sm text-red-700">{error}</p>}
      {confirmClose && (
        <Dialog title={t('incidentStatus.close')} onClose={() => setConfirmClose(false)}>
          <p className="text-sm text-slate-700 mb-4">{t('incidentStatus.closeConfirm')}</p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setConfirmClose(false)}
              className={`${button} border-slate-300 hover:bg-slate-50`}
            >
              {t('incidentStatus.cancel')}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void change('closed')}
              className={`${button} border-red-600 bg-red-600 text-white hover:bg-red-700`}
            >
              {t('incidentStatus.close')}
            </button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
