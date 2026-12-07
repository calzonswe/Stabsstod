// B6: confirm dialog for "Logga ut" with an optional wipe of this device's
// local data. Warns when the local outbox still holds unsynced changes.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LocalStore } from '../localStore.js';
import { Dialog } from './Dialog.js';

export function LogoutDialog({
  userId,
  onCancel,
  onConfirm,
}: {
  userId: string;
  onCancel: () => void;
  onConfirm: (wipeLocal: boolean) => void;
}) {
  const { t } = useTranslation();
  const [wipe, setWipe] = useState(false);
  const [pending, setPending] = useState(0);

  useEffect(() => {
    const store = new LocalStore({ userId });
    let cancelled = false;
    store
      .getPendingOutbox()
      .then((entries) => {
        if (!cancelled) setPending(entries.length);
      })
      .catch((err: unknown) => console.error('Could not count unsynced changes:', err))
      .finally(() => void store.close().catch(() => undefined));
    return () => {
      cancelled = true;
    };
  }, [userId]);

  return (
    <Dialog title={t('logout.title')} onClose={onCancel}>
      <div className="space-y-4">
        <label className="flex items-center gap-2 text-sm text-slate-800">
          <input type="checkbox" checked={wipe} onChange={(e) => setWipe(e.target.checked)} />
          {t('logout.wipeLocal')}
        </label>
        {wipe && pending > 0 && (
          <p role="alert" className="text-sm text-red-700">
            {t('logout.unsyncedWarning', { count: pending })}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="px-3 py-1.5 text-sm border border-slate-300 rounded hover:bg-slate-50"
          >
            {t('logout.cancel')}
          </button>
          <button
            type="button"
            onClick={() => onConfirm(wipe)}
            className="px-3 py-1.5 text-sm bg-indigo-600 text-white rounded hover:bg-indigo-700"
          >
            {t('auth.nav.logout')}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
