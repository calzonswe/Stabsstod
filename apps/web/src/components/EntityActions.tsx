// EntityActions — plan.md §5.2 / B9
//
// One shared control for every entity type: a "Konflikt" badge when the
// entity has concurrent versions, and a "Versioner" button. Both open a
// dialog with
//   - the conflict view (all heads, per-field differences, "use this
//     version" for users with write access), and
//   - the full version history with per-field changes.
// Resolving writes ONE new version whose parents are all current heads
// (useResolveConflict), through the normal offline-first write path.

import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { RecordEnvelope } from '@stabsstod/shared';
import type { LocalStore, MaterializedEntity } from '../localStore.js';
import { useResolveConflict } from '../hooks/useResolveConflict.js';
import { ConflictBanner } from './ConflictBanner.js';
import { Dialog } from './Dialog.js';
import { EntityHistoryList } from './EntityHistory.js';
import { ErrorNotice } from './ErrorNotice.js';

export interface EntityActionsProps {
  entity: MaterializedEntity;
  /** i18n'd labels for the diff view (dotted keys for nested fields). */
  fieldLabels: Record<string, string>;
  /** Overall gate (resolvePermissions(): at least one version may be kept). */
  canWrite: boolean;
  /** Per-version gate (resolvePermissions()); default: every version. */
  canResolveWith?: (head: RecordEnvelope) => boolean;
  /** Where the resolving version is written. */
  store: LocalStore | null;
  /** Signed-in user id — the author of the resolving version. */
  actorUserId: string;
  onResolved?: () => void;
  /** More about the versions, shown last in the dialog. */
  children?: ReactNode;
}

export function EntityActions({
  entity,
  fieldLabels,
  canWrite,
  canResolveWith,
  store,
  actorUserId,
  onResolved,
  children,
}: EntityActionsProps) {
  const { t } = useTranslation();
  const resolve = useResolveConflict(store);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');

  async function handleMerge(selected: RecordEnvelope) {
    setError('');
    try {
      await resolve({
        entity,
        chosenPayload: selected.payload,
        actorUserId,
        functionId: selected.functionId,
        kind: selected.kind,
      });
      setOpen(false);
      onResolved?.();
    } catch (err) {
      console.error('resolving conflict failed', entity.entityId, err);
      setError(err instanceof Error ? err.message : t('conflict.resolveFailed'));
    }
  }

  return (
    <>
      <span className="inline-flex items-center gap-1">
        {entity.conflict && (
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="px-2 py-0.5 rounded text-xs bg-amber-100 text-amber-700 hover:bg-amber-200"
          >
            {t('conflict.title')}
          </button>
        )}
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="px-2 py-0.5 text-xs border border-slate-300 rounded text-slate-600 hover:bg-slate-50"
        >
          {t('entityActions.versions')}
        </button>
      </span>
      {open && (
        <Dialog
          title={t('entityActions.versions')}
          onClose={() => setOpen(false)}
          widthClass="max-w-3xl max-h-[85vh] overflow-y-auto"
        >
          <div className="space-y-4">
            {error && <ErrorNotice message={error} />}
            {entity.conflict && (
              <ConflictBanner
                entityId={entity.entityId}
                heads={entity.heads}
                current={entity.current}
                fieldLabels={fieldLabels}
                canWrite={canWrite}
                canResolveWith={canResolveWith}
                onMerge={handleMerge}
              />
            )}
            <div>
              <h3 className="text-sm font-semibold text-slate-800 mb-2">{t('history.title')}</h3>
              <EntityHistoryList history={entity.history} fieldLabels={fieldLabels} />
            </div>
            {children}
          </div>
        </Dialog>
      )}
    </>
  );
}
