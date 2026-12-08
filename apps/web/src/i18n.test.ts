/// <reference types="vite/client" />
import { describe, expect, it } from 'vitest';
import {
  ActorStatus,
  BriefingKind,
  BriefingStatus,
  FactItemStatus,
  MapFeatureLayer,
  MapFeatureSeverity,
  MapFeatureValidity,
  PROTECTED_VALUES,
  ResourceStatus,
  ResourceType,
  ScenarioHorizon,
  ScenarioLikelihood,
  ShiftRole,
  TaskPriority,
  TaskReportForm,
  TaskStatus,
  TimelineEventScope,
  TimelineEventType,
} from '@stabsstod/shared';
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
    const single = /(^|[^{])\{[\w.]+\}(?!\})/;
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

describe('i18n enum coverage (dynamic keys)', () => {
  const families: Record<string, Record<string, string> | string[]> = {
    'incidents.status': ['active', 'winding_down', 'closed'],
    'shifts.role': ShiftRole,
    'tasks.kanban': TaskStatus,
    'tasks.form.priority': TaskPriority,
    'tasks.form.reportForm': TaskReportForm,
    'resources.status': ResourceStatus,
    'resources.type': ResourceType,
    'facts.status': FactItemStatus,
    'actors.status': ActorStatus,
    'timeline.type': TimelineEventType,
    'timeline.scope': TimelineEventScope,
    'briefings.kind': BriefingKind,
    'briefings.status': BriefingStatus,
    'map.layer': MapFeatureLayer,
    'map.severity': MapFeatureSeverity,
    'map.validity': MapFeatureValidity,
    'scenarios.horizon': ScenarioHorizon,
    'scenarios.likelihood': ScenarioLikelihood,
    'situation.protected': [...PROTECTED_VALUES],
    'incidents.preset': ['small', 'medium', 'continental'],
  };
  for (const [prefix, values] of Object.entries(families)) {
    it(`${prefix} has a key for every value in both languages`, () => {
      const list = Array.isArray(values) ? values : Object.values(values);
      expect(list.length).toBeGreaterThan(0);
      const svKeys = new Set(Object.keys(sv));
      const enKeys = new Set(Object.keys(en));
      const missing = list
        .flatMap((v) => [`${prefix}.${v}`])
        .filter((k) => !svKeys.has(k) || !enKeys.has(k));
      expect(missing).toEqual([]);
    });
  }
});
