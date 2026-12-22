// Text diff for situation snapshots — plan.md §5 / M18
//
// A small, dependency-free line diff (LCS based) used to show what changed
// between two versions of a situation snapshot. Pure and deterministic.

import { normalizeProtectedValues, type ProtectedValue } from './entityRegistry.js';

export type DiffLine = {
  kind: 'same' | 'added' | 'removed';
  text: string;
};

/**
 * Line diff of two texts (split on \n). Trailing newline produces no extra
 * empty line. Classic LCS table — fine for snapshot-sized texts.
 */
export function diffLines(a: string, b: string): DiffLine[] {
  const left = a === '' ? [] : a.split('\n');
  const right = b === '' ? [] : b.split('\n');

  const n = left.length;
  const m = right.length;

  // lcs[i][j] = length of LCS of left[i..] and right[j..]
  const lcs: number[][] = Array.from({ length: n + 1 }, () =>
    new Array<number>(m + 1).fill(0),
  );
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i][j] =
        left[i] === right[j]
          ? lcs[i + 1][j + 1] + 1
          : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }

  const result: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (left[i] === right[j]) {
      result.push({ kind: 'same', text: left[i] });
      i++;
      j++;
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) {
      result.push({ kind: 'removed', text: left[i] });
      i++;
    } else {
      result.push({ kind: 'added', text: right[j] });
      j++;
    }
  }
  while (i < n) {
    result.push({ kind: 'removed', text: left[i] });
    i++;
  }
  while (j < m) {
    result.push({ kind: 'added', text: right[j] });
    j++;
  }
  return result;
}

export type SnapshotTextLabels = {
  whatHappened: string;
  current: string;
  consequences: string;
  fakta: string;
  innebord: string;
  slutsats: string;
  protectedValues: string;
};

/** Default (Swedish) section labels; the UI passes translated ones (M18). */
export const DEFAULT_SNAPSHOT_LABELS: SnapshotTextLabels = {
  whatHappened: 'Vad har hänt',
  current: 'Nuvarande läge',
  consequences: 'Konsekvenser',
  fakta: 'Fakta',
  innebord: 'Innebörd',
  slutsats: 'Slutsats',
  protectedValues: 'Skyddsvärden',
};

/**
 * Flatten a snapshot payload to comparable text, section by section — used
 * as input to diffLines when comparing two versions. `labels` names the
 * sections (translated by the caller); defaults to Swedish.
 */
export function renderSnapshotText(
  payload: {
    whatHappened?: string;
    current?: string;
    consequences?: string;
    fis?: { fakta?: string; innebord?: string; slutsats?: string };
    protectedValues?: string[];
  },
  labels: SnapshotTextLabels = DEFAULT_SNAPSHOT_LABELS,
  /** Display name for a (normalized) protected value; defaults to the raw id. */
  protectedValueLabel: (v: ProtectedValue) => string = (v) => v,
): string {
  const parts: string[] = [];
  if (payload.whatHappened) parts.push(`${labels.whatHappened}: ${payload.whatHappened}`);
  if (payload.current) parts.push(`${labels.current}: ${payload.current}`);
  if (payload.consequences) parts.push(`${labels.consequences}: ${payload.consequences}`);
  if (payload.fis) {
    if (payload.fis.fakta) parts.push(`${labels.fakta}: ${payload.fis.fakta}`);
    if (payload.fis.innebord) parts.push(`${labels.innebord}: ${payload.fis.innebord}`);
    if (payload.fis.slutsats) parts.push(`${labels.slutsats}: ${payload.fis.slutsats}`);
  }
  if (payload.protectedValues && payload.protectedValues.length > 0) {
    parts.push(`${labels.protectedValues}: ${normalizeProtectedValues(payload.protectedValues)
      .map(protectedValueLabel)
      .join(', ')}`);
  }
  return parts.join('\n');
}

// ---------------------------------------------------------------------------
// Per-field payload diff — M18/M19
//
// Used by the conflict and version-history views on every entity type: a
// payload is flattened to `field -> display text` (nested objects become
// dotted keys such as `fis.fakta`), and two versions are compared field by
// field. The UI maps field keys to translated labels.
// ---------------------------------------------------------------------------

export type FieldChange = {
  field: string;
  /** Value in the older/left version; null when the field is absent there. */
  before: string | null;
  /** Value in the newer/right version; null when the field is absent there. */
  after: string | null;
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function scalarText(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value);
}

/**
 * Flatten a payload to `field -> text`. null/undefined fields are left out;
 * arrays of scalars become a comma-separated list, other arrays JSON. A
 * non-object payload is returned under the empty key.
 */
export function flattenPayload(payload: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (payload === null || payload === undefined) return out;
  if (!isPlainObject(payload)) {
    out[''] = scalarText(payload);
    return out;
  }
  const walk = (obj: Record<string, unknown>, prefix: string) => {
    for (const [key, value] of Object.entries(obj)) {
      const path = prefix ? `${prefix}.${key}` : key;
      if (value === null || value === undefined) continue;
      if (isPlainObject(value)) {
        walk(value, path);
      } else if (Array.isArray(value)) {
        out[path] = value.every((v) => v === null || typeof v !== 'object')
          ? value.map((v) => String(v)).join(', ')
          : JSON.stringify(value);
      } else {
        out[path] = scalarText(value);
      }
    }
  };
  walk(payload, '');
  return out;
}

/** Field-by-field differences between two payloads, sorted by field key. */
export function diffFields(before: unknown, after: unknown): FieldChange[] {
  const a = flattenPayload(before);
  const b = flattenPayload(after);
  const keys = Array.from(new Set([...Object.keys(a), ...Object.keys(b)])).sort();
  const changes: FieldChange[] = [];
  for (const field of keys) {
    const x = a[field] ?? null;
    const y = b[field] ?? null;
    if (x !== y) changes.push({ field, before: x, after: y });
  }
  return changes;
}

/** Field keys whose value differs between any of the given payloads (sorted). */
export function differingFields(payloads: unknown[]): string[] {
  const flat = payloads.map(flattenPayload);
  const keys = Array.from(new Set(flat.flatMap((f) => Object.keys(f)))).sort();
  return keys.filter((key) => new Set(flat.map((f) => f[key] ?? null)).size > 1);
}
