import { describe, expect, it } from 'vitest';
import { fieldLabel, fieldValueText } from './fieldLabel.js';
import { formatDateTime } from '../time.js';

describe('fieldLabel', () => {
  it('uses the exact label, then the top-level label as prefix, then the raw key', () => {
    const labels = { title: 'Rubrik', fis: 'FIS' };
    expect(fieldLabel('title', labels)).toBe('Rubrik');
    expect(fieldLabel('fis.fakta', labels)).toBe('FIS › fakta');
    expect(fieldLabel('other', labels)).toBe('other');
  });
});

describe('fieldValueText', () => {
  it('formats ISO UTC timestamps in the display zone and leaves other text alone', () => {
    const fmt = (iso: string) => formatDateTime(iso, 'sv', 'Europe/Stockholm');
    expect(fieldValueText('2026-07-01T10:00:00.000Z', fmt)).toBe('2026-07-01 12:00');
    expect(fieldValueText('Brand i lager', fmt)).toBe('Brand i lager');
    expect(fieldValueText('2026-07-01', fmt)).toBe('2026-07-01');
  });
});
