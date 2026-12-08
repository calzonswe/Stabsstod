// Write controls — B11
//
// <FunctionPicker>: which function a new record is written for. Shown only
// when the user has more than one allowed choice (e.g. chief/deputy: "Whole
// incident" or one of their functions; staff in two functions).
// <WriteHint>: the short reason write controls are disabled (no function,
// no permission, incident closed).

import { useTranslation } from 'react-i18next';
import { useMemberNames } from '../hooks/useMemberNames.js';
import type { WriteBlockReason } from '../writeContext.js';

export interface FunctionPickerProps {
  options: (string | null)[];
  value: string | null;
  onChange: (functionId: string | null) => void;
  /** Function names; falls back to the id when a name is unknown. */
  functions?: { id: string; name: string }[];
  testId?: string;
}

const NULL_VALUE = '__incident__';

export function FunctionPicker({ options, value, onChange, functions = [], testId }: FunctionPickerProps) {
  const { t } = useTranslation();
  const metaNames = useMemberNames();
  if (options.length <= 1) return null;
  const nameOf = (id: string | null) =>
    id === null ? t('write.wholeIncident') : (functions.find((f) => f.id === id)?.name ?? metaNames.functionName(id));
  return (
    <label className="block">
      <span className="block text-xs font-medium text-slate-600 mb-1">{t('write.function')}</span>
      <select
        value={value ?? NULL_VALUE}
        onChange={(e) => onChange(e.target.value === NULL_VALUE ? null : e.target.value)}
        aria-label={t('write.function')}
        data-testid={testId ?? 'function-picker'}
        className="w-full px-3 py-2 border border-slate-300 rounded text-sm bg-white"
      >
        {options.map((id) => (
          <option key={id ?? NULL_VALUE} value={id ?? NULL_VALUE}>
            {nameOf(id)}
          </option>
        ))}
      </select>
    </label>
  );
}

export function WriteHint({ reason }: { reason: WriteBlockReason | null }) {
  const { t } = useTranslation();
  if (!reason) return null;
  return (
    <p className="text-xs text-slate-500" data-testid="write-hint">
      {t(`write.${reason}`)}
    </p>
  );
}
