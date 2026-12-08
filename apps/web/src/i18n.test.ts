/// <reference types="vite/client" />
import { describe, expect, it } from 'vitest';
import sv from './locales/sv.json' with { type: 'json' };
import en from './locales/en.json' with { type: 'json' };

const sources = import.meta.glob<string>('./**/*.{ts,tsx}', {
  query: '?raw',
  import: 'default',
  eager: true,
});

describe('i18n key parity', () => {
  it('sv and en have the same keys', () => {
    const svKeys = Object.keys(sv).sort();
    const enKeys = Object.keys(en).sort();
    expect(svKeys).toEqual(enKeys);
  });

  it('all values are non-empty strings', () => {
    for (const value of Object.values(sv)) {
      expect(typeof value).toBe('string');
      expect(value.length).toBeGreaterThan(0);
    }
    for (const value of Object.values(en)) {
      expect(typeof value).toBe('string');
      expect(value.length).toBeGreaterThan(0);
    }
  });

  it('uses only {{double}} brace interpolation', () => {
    const single = /(^|[^{])\{[a-zA-Z]+\}(?!\})/;
    const bad = [...Object.entries(sv), ...Object.entries(en)]
      .filter(([, v]) => typeof v === 'string' && single.test(v))
      .map(([k]) => k);
    expect(bad).toEqual([]);
  });

  it('every literal t() key used in source exists in sv.json and en.json', () => {
    const svKeys = new Set(Object.keys(sv));
    const enKeys = new Set(Object.keys(en));
    const used = new Set<string>();
    // Only static keys: a quote straight after "t(". Template-literal keys
    // (t(`geo.kind.${kind}`)) are dynamic and skipped here.
    for (const [file, text] of Object.entries(sources)) {
      if (/\.test\.tsx?$/.test(file)) continue;
      for (const m of text.matchAll(/\bt\(\s*['"]([a-zA-Z0-9_.]+)['"]/g)) used.add(m[1]);
    }
    const has = (keys: Set<string>, k: string) =>
      keys.has(k) || [...keys].some((x) => x.startsWith(`${k}_`));
    expect([...used].filter((k) => !has(svKeys, k))).toEqual([]);
    expect([...used].filter((k) => !has(enKeys, k))).toEqual([]);
  });
});
