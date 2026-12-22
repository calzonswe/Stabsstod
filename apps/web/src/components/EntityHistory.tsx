// EntityHistory — plan.md §5 / M14, M19
//
// All versions of an entity ordered by HLC, each with the fields it changed
// compared with its parent version (per-field detail, labelled via
// fieldLabels). EntityHistoryList is the table alone (used inside
// EntityActions); EntityHistory wraps it in a dialog.

import { formatDateTime, useDisplayTimeZone } from '../time.js';
import { useTranslation } from 'react-i18next';
import { useMemberNames } from '../hooks/useMemberNames.js';
import { diffFields, hlcParse, type RecordEnvelope } from '@stabsstod/shared';
import { Dialog } from './Dialog.js';
import { fieldLabel, fieldValueText } from './fieldLabel.js';
import { codeLabel } from './valueLabel.js';

export interface EntityHistoryListProps {
  history: RecordEnvelope[];
  fieldLabels?: Record<string, string>;
}

/** The parent version a record is compared with: its latest put parent. */
function parentPayload(record: RecordEnvelope, history: RecordEnvelope[]): unknown {
  let parent: RecordEnvelope | undefined;
  for (const r of history) {
    if (record.parentIds.includes(r.id) && r.kind === 'put') parent = r;
  }
  return parent?.payload ?? null;
}

export function EntityHistoryList({ history, fieldLabels = {} }: EntityHistoryListProps) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'en' ? 'en' : 'sv';
  const tz = useDisplayTimeZone();
  const { userName, knownName } = useMemberNames();

  const formatTime = (hlc: string) => {
    const { wall } = hlcParse(hlc);
    return formatDateTime(new Date(wall).toISOString(), lang, tz);
  };
  // Ids stored in payload fields (assignee, decided by, ...) show as names.
  const showValue = (type: string, field: string, v: string) =>
    codeLabel(t, type, field, v) ?? knownName(v) ?? fieldValueText(v, (iso) => formatDateTime(iso, lang, tz));

  return (
    <table data-testid="entity-history" className="w-full text-left text-sm divide-y divide-slate-100">
      <thead>
        <tr className="bg-slate-50 border-b border-slate-200">
          <th scope="col" className="px-3 py-2 text-slate-600 font-medium">{t('history.kind')}</th>
          <th scope="col" className="px-3 py-2 text-slate-600 font-medium">{t('history.author')}</th>
          <th scope="col" className="px-3 py-2 text-slate-600 font-medium">{t('history.time')}</th>
          <th scope="col" className="px-3 py-2 text-slate-600 font-medium">{t('history.changes')}</th>
        </tr>
      </thead>
      <tbody>
        {history.map((record) => {
          const reason =
            record.kind === 'retract'
              ? (record.payload as { reason?: unknown } | null)?.reason
              : undefined;
          const changes =
            record.kind === 'put' ? diffFields(parentPayload(record, history), record.payload) : [];
          return (
            <tr key={record.id} className="hover:bg-slate-50 align-top">
              <td className="px-3 py-2">
                <span
                  className={`px-2 py-0.5 rounded text-xs ${
                    record.kind === 'put' ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'
                  }`}
                >
                  {record.kind === 'put' ? t('history.put') : t('history.retract')}
                </span>
                {record.parentIds.length > 1 && (
                  <span className="ml-1 px-2 py-0.5 rounded text-xs bg-amber-100 text-amber-700">
                    {t('history.resolved')}
                  </span>
                )}
              </td>
              <td className="px-3 py-2 text-slate-600 truncate">{userName(record.authorId)}</td>
              <td className="px-3 py-2 text-slate-600 whitespace-nowrap">{formatTime(record.hlc)}</td>
              <td className="px-3 py-2 text-slate-700 text-xs">
                {record.kind === 'retract' ? (
                  typeof reason === 'string' && reason ? `${t('history.reason')}: ${reason}` : ''
                ) : changes.length === 0 ? (
                  <span className="text-slate-400">{t('history.noChanges')}</span>
                ) : (
                  <ul className="space-y-0.5">
                    {changes.map((c) => (
                      <li key={c.field} className="break-words">
                        <span className="font-medium">{fieldLabel(c.field, fieldLabels)}</span>
                        {': '}
                        {c.before !== null && (
                          <>
                            <span className="line-through text-slate-400">{showValue(record.entityType, c.field, c.before)}</span>
                            {' → '}
                          </>
                        )}
                        {c.after !== null ? showValue(record.entityType, c.field, c.after) : <span className="text-slate-400">{t('conflict.empty')}</span>}
                      </li>
                    ))}
                  </ul>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export interface EntityHistoryProps {
  entityId: string;
  history: RecordEnvelope[];
  isOpen: boolean;
  onClose: () => void;
  fieldLabels?: Record<string, string>;
}

export function EntityHistory({ history, isOpen, onClose, fieldLabels }: EntityHistoryProps) {
  const { t } = useTranslation();
  if (!isOpen) {
    return null;
  }
  return (
    <Dialog title={t('history.title')} onClose={onClose} widthClass="max-w-2xl max-h-[80vh] overflow-y-auto">
      <EntityHistoryList history={history} fieldLabels={fieldLabels} />
    </Dialog>
  );
}
