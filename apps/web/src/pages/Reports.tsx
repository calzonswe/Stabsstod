// Reports hub — B7. One place that links every reporting feature:
// sitrep, archive export, closure plan, evaluation, wall display.
// Cards the actor cannot use are shown disabled with the reason.

import { formatDate } from '../time.js';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { Actor } from '@stabsstod/shared';
import { writableFunctionIds } from '../writeContext.js';

type Props = {
  incidentId: string;
  actor: Actor | null;
  incidentName?: string;
  /** Incident status: a closed incident is read-only except evaluation (M36). */
  incidentStatus?: string;
};

const CARD = 'bg-white border border-slate-200 rounded-lg shadow-sm p-4 flex flex-col gap-2';
const BTN = 'px-3 py-2 rounded text-sm font-medium bg-indigo-600 text-white hover:bg-indigo-700';
const DISABLED = 'opacity-60';

function slug(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9åäö]+/gi, '-')
      .replace(/^-+|-+$/g, '') || 'incident'
  );
}

export default function Reports({ incidentId, actor, incidentName, incidentStatus }: Props) {
  const { t } = useTranslation();
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');

  const isMember = actor !== null;
  // Mirrors apps/api/src/export.ts: only chief_of_staff / deputy_chief may export.
  const canExport = actor?.role === 'chief_of_staff' || actor?.role === 'deputy_chief';
  // Same check as the server's push (B11): evaluation is writable for one's
  // own function (staff included), and stays writable on a closed incident.
  const canWriteClosure =
    writableFunctionIds(actor, 'closure_plan', {}, incidentStatus).length > 0;
  const canWriteEvaluation =
    writableFunctionIds(actor, 'evaluation', {}, incidentStatus).length > 0;

  async function exportArchive() {
    setExporting(true);
    setExportError('');
    try {
      const res = await fetch('/api/export/archive', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ incidentId }),
      });
      if (!res.ok) throw new Error(`export failed: ${res.status}`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `arkiv-${slug(incidentName ?? incidentId)}-${formatDate(new Date().toISOString())}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error('Archive export failed', err);
      setExportError(t('reports.export.failed'));
    } finally {
      setExporting(false);
    }
  }

  const base = `/incidents/${incidentId}`;
  const linkCard = (
    key: string,
    to: string,
    enabled: boolean,
    note: string | null,
    newTab = false,
  ) => (
    <section className={`${CARD} ${enabled ? '' : DISABLED}`}>
      <h3 className="font-semibold text-slate-900">{t(`reports.${key}.title`)}</h3>
      <p className="text-sm text-slate-600">{t(`reports.${key}.desc`)}</p>
      {enabled ? (
        <Link
          to={to}
          className={BTN + ' self-start'}
          {...(newTab ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
        >
          {t(`reports.${key}.open`)}
        </Link>
      ) : (
        <span aria-disabled="true" className="px-3 py-2 rounded text-sm bg-slate-200 text-slate-500 self-start">
          {t(`reports.${key}.open`)}
        </span>
      )}
      {note && <p className="text-xs text-slate-500">{note}</p>}
    </section>
  );

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
      {linkCard('sitrep', `${base}/sitrep`, isMember, isMember ? null : t('reports.reason.member'))}

      <section className={`${CARD} ${canExport ? '' : DISABLED}`}>
        <h3 className="font-semibold text-slate-900">{t('reports.export.title')}</h3>
        <p className="text-sm text-slate-600">{t('reports.export.desc')}</p>
        <button
          type="button"
          className={BTN + ' self-start disabled:bg-slate-200 disabled:text-slate-500'}
          disabled={!canExport || exporting}
          onClick={() => void exportArchive()}
        >
          {exporting ? t('reports.export.working') : t('reports.export.open')}
        </button>
        {!canExport && <p className="text-xs text-slate-500">{t('reports.reason.chief')}</p>}
        {exportError && (
          <p role="alert" className="text-xs text-red-700">
            {exportError}
          </p>
        )}
      </section>

      {linkCard(
        'closure',
        `${base}/closure-plan`,
        isMember,
        !isMember ? t('reports.reason.member') : canWriteClosure ? null : t('reports.reason.viewOnly'),
      )}
      {linkCard(
        'evaluation',
        `${base}/evaluation`,
        isMember,
        !isMember ? t('reports.reason.member') : canWriteEvaluation ? null : t('reports.reason.viewOnly'),
      )}
      {linkCard('wall', `${base}/wall`, isMember, isMember ? null : t('reports.reason.member'), true)}
    </div>
  );
}
