// Retracted items in module lists — D5 (plan.md §5.2)
//
// "A retract record as current means the entity is shown as retracted
// (struck through, reason visible, still searchable)."
//
// - useShowRetracted / <ShowRetractedToggle>: one "Show retracted" setting
//   for every module list, default ON (the literal reading of §5.2), kept per
//   browser in localStorage.
// - <RetractedNote>: the "Retracted" badge plus the reason.
// - <RetractDialog>: the shared "retract with reason" dialog.

import { useCallback, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Dialog } from './Dialog.js';

const STORAGE_KEY = 'stabsstod.showRetracted';

function readShowRetracted(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) !== '0';
  } catch {
    return true;
  }
}

export function useShowRetracted(): [boolean, (value: boolean) => void] {
  const [value, setValue] = useState(readShowRetracted);
  const set = useCallback((next: boolean) => {
    setValue(next);
    try {
      localStorage.setItem(STORAGE_KEY, next ? '1' : '0');
    } catch (err) {
      console.error('useShowRetracted: could not store the setting', err);
    }
  }, []);
  return [value, set];
}

export function ShowRetractedToggle({
  value,
  onChange,
}: {
  value: boolean;
  onChange: (value: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 select-none">
      <input
        type="checkbox"
        checked={value}
        onChange={(e) => onChange(e.target.checked)}
        data-testid="show-retracted"
      />
      {t('retracted.show')}
    </label>
  );
}

export function RetractedNote({ reason }: { reason: string | null }) {
  const { t } = useTranslation();
  return (
    <span className="inline-flex flex-wrap items-center gap-1 text-xs" data-testid="retracted-note">
      <span className="px-1.5 py-0.5 rounded bg-red-100 text-red-700 no-underline">
        {t('retracted.badge')}
      </span>
      {reason && <span className="text-slate-600">{t('retracted.reason', { reason })}</span>}
    </span>
  );
}

/** Tailwind classes for the text of a retracted item. */
export const RETRACTED_TEXT = 'line-through text-slate-400';

export function RetractDialog({
  title,
  onConfirm,
  onClose,
}: {
  title?: string;
  onConfirm: (reason: string) => Promise<void> | void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const trimmed = reason.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      await onConfirm(trimmed);
      onClose();
    } catch (err) {
      // Stay open so the reason is not lost; the user can try again.
      console.error('RetractDialog: retract failed', err);
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog title={title ?? t('retract.dialogTitle')} onClose={onClose}>
      <form onSubmit={(e) => void submit(e)} className="space-y-3">
        <p className="text-sm text-slate-600">{t('retract.hint')}</p>
        <label className="block">
          <span className="block text-xs font-medium text-slate-600 mb-1">{t('retract.reason')}</span>
          <input
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={2000}
            aria-label={t('retract.reason')}
            className="w-full px-3 py-2 border border-slate-300 rounded text-sm"
          />
        </label>
        {failed && <p className="text-sm text-red-700">{t('retract.failed')}</p>}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 text-sm border border-slate-300 rounded hover:bg-slate-50"
          >
            {t('retract.cancel')}
          </button>
          <button
            type="submit"
            disabled={!reason.trim() || busy}
            className="px-3 py-1.5 text-sm bg-red-600 text-white rounded hover:bg-red-700 disabled:opacity-50"
          >
            {t('retract.confirm')}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
