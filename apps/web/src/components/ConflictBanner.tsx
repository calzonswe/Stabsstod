// ConflictBanner — plan.md §5 / M14, M18, M19
//
// Shows all heads of a conflict side by side with author, time and the
// fields that differ between them (per-field detail, labelled via
// fieldLabels). "Use this version" writes a merge record with all heads as
// parents (done by the caller in onMerge). Without write access the versions
// are shown but the resolve buttons are hidden.

import { formatDateTime, useDisplayTimeZone } from '../time.js';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  differingFields,
  flattenPayload,
  hlcCompare,
  hlcParse,
  type RecordEnvelope,
} from '@stabsstod/shared';
import { useMemberNames } from '../hooks/useMemberNames.js';
import { fieldLabel, fieldValueText } from './fieldLabel.js';
import { codeLabel } from './valueLabel.js';

export interface ConflictBannerProps {
  entityId: string;
  heads: RecordEnvelope[];
  current: RecordEnvelope | null;
  onMerge: (selectedHead: RecordEnvelope, allHeads: RecordEnvelope[]) => void | Promise<void>;
  /** i18n'd labels for payload fields (dotted keys for nested fields). */
  fieldLabels?: Record<string, string>;
  /** False hides the resolve buttons (read-only viewers). Default true. */
  canWrite?: boolean;
  /**
   * Per-version gate: only versions the user may keep (the server would
   * accept the resolving record) get a button. Default: all.
   */
  canResolveWith?: (head: RecordEnvelope) => boolean;
}

export function ConflictBanner({
  heads,
  current: currentProp,
  onMerge,
  fieldLabels = {},
  canWrite = true,
  canResolveWith,
}: ConflictBannerProps) {
  const { t, i18n } = useTranslation();
  const { userName, knownName } = useMemberNames();
  const lang = i18n.language === 'en' ? 'en' : 'sv';
  const tz = useDisplayTimeZone();
  const [merging, setMerging] = useState<string | null>(null);

  // Compute current from heads if not provided (uses highest HLC, tie-break deviceId)
  const current = currentProp ?? heads.reduce((best, h) => {
    const c = hlcCompare(h.hlc, best.hlc);
    if (c > 0) return h;
    if (c < 0) return best;
    return h.deviceId > best.deviceId ? h : best;
  }, heads[0]);

  const formatTime = (hlc: string) => {
    const { wall } = hlcParse(hlc);
    return formatDateTime(new Date(wall).toISOString(), lang, tz);
  };

  const showValue = (type: string, field: string, v: string) =>
    codeLabel(t, type, field, v) ?? knownName(v) ?? fieldValueText(v, (iso) => formatDateTime(iso, lang, tz));

  // Only the fields that actually differ between the versions are shown.
  const fields = differingFields(heads.map((h) => (h.kind === 'retract' ? null : h.payload)));

  const handleMerge = async (selectedHead: RecordEnvelope) => {
    setMerging(selectedHead.id);
    try {
      await onMerge(selectedHead, heads);
    } finally {
      setMerging(null);
    }
  };

  return (
    <section
      data-testid="conflict-banner"
      className="border border-amber-200 bg-amber-50 rounded-lg p-4 mb-4"
    >
      <h2 className="text-sm font-bold text-amber-800 mb-2">{t('conflict.title')}</h2>
      <p className="text-xs text-amber-700 mb-3">{t('conflict.subtitle')}</p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {heads.map((head) => {
          const isCurrent = head.id === current.id;
          const isMerging = merging === head.id;
          const flat = head.kind === 'retract' ? {} : flattenPayload(head.payload);
          const reason =
            head.kind === 'retract'
              ? (head.payload as { reason?: unknown } | null)?.reason
              : undefined;
          const buttonClass = isCurrent
            ? 'bg-indigo-600 text-white hover:bg-indigo-700 disabled:bg-indigo-600'
            : 'bg-slate-100 text-slate-700 hover:bg-slate-200 disabled:bg-slate-100';
          return (
            <div
              key={head.id}
              className={`rounded p-3 border ${
                isCurrent ? 'border-indigo-500 bg-indigo-50' : 'border-slate-200 bg-white'
              }`}
            >
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-medium text-slate-600">{t('conflict.author')}</span>
                <span className="text-xs text-slate-500 truncate">{userName(head.authorId)}</span>
              </div>
              <div className="mb-2">
                <span className="text-xs font-medium text-slate-600 block">{t('conflict.time')}</span>
                <span className="text-xs text-slate-500">{formatTime(head.hlc)}</span>
              </div>
              <div className="mb-3">
                <span className="text-xs font-medium text-slate-600 block">
                  {t('conflict.differences')}
                </span>
                {head.kind === 'retract' ? (
                  <p className="text-xs text-red-700">
                    {t('conflict.retracted')}
                    {typeof reason === 'string' && reason ? `: ${reason}` : ''}
                  </p>
                ) : fields.length === 0 ? (
                  <p className="text-xs text-slate-500">{t('conflict.sameContent')}</p>
                ) : (
                  <dl className="text-xs space-y-1">
                    {fields.map((field) => (
                      <div key={field}>
                        <dt className="font-medium text-slate-600">
                          {fieldLabel(field, fieldLabels)}
                        </dt>
                        <dd className="text-slate-800 whitespace-pre-wrap break-words">
                          {flat[field] !== undefined ? showValue(head.entityType, field, flat[field]) : <span className="text-slate-400">{t('conflict.empty')}</span>}
                        </dd>
                      </div>
                    ))}
                  </dl>
                )}
              </div>
              {canWrite && (canResolveWith ? canResolveWith(head) : true) && (
                <button
                  onClick={() => void handleMerge(head)}
                  disabled={merging !== null}
                  className={`w-full py-1.5 rounded text-sm transition-colors disabled:opacity-50 ${buttonClass}`}
                >
                  {isMerging
                    ? t('conflict.merging')
                    : isCurrent
                      ? t('conflict.current')
                      : t('conflict.useThis')}
                </button>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
