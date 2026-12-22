// diffLines tests — M18

import { describe, expect, it } from 'vitest';
import { diffFields, differingFields, diffLines, flattenPayload, renderSnapshotText } from './diff.js';

describe('diffLines', () => {
  it('identical texts → all same lines', () => {
    const d = diffLines('a\nb\nc', 'a\nb\nc');
    expect(d).toEqual([
      { kind: 'same', text: 'a' },
      { kind: 'same', text: 'b' },
      { kind: 'same', text: 'c' },
    ]);
  });

  it('detects added lines', () => {
    const d = diffLines('a\nc', 'a\nb\nc');
    expect(d).toEqual([
      { kind: 'same', text: 'a' },
      { kind: 'added', text: 'b' },
      { kind: 'same', text: 'c' },
    ]);
  });

  it('detects removed lines', () => {
    const d = diffLines('a\nb\nc', 'a\nc');
    expect(d).toEqual([
      { kind: 'same', text: 'a' },
      { kind: 'removed', text: 'b' },
      { kind: 'same', text: 'c' },
    ]);
  });

  it('handles replacement of a line', () => {
    const d = diffLines('old status', 'new status');
    expect(d).toEqual([
      { kind: 'removed', text: 'old status' },
      { kind: 'added', text: 'new status' },
    ]);
  });

  it('handles empty inputs', () => {
    expect(diffLines('', '')).toEqual([]);
    expect(diffLines('', 'a')).toEqual([{ kind: 'added', text: 'a' }]);
    expect(diffLines('a', '')).toEqual([{ kind: 'removed', text: 'a' }]);
  });

  it('is deterministic for the same inputs', () => {
    const a = 'x\ny\nz\nw';
    const b = 'x\nq\nz\nw';
    expect(diffLines(a, b)).toEqual(diffLines(a, b));
  });
});

describe('renderSnapshotText', () => {
  it('flattens all sections in a stable order', () => {
    const text = renderSnapshotText({
      whatHappened: 'Brand',
      current: 'Släckt',
      consequences: 'Rök',
      fis: { fakta: 'F', innebord: 'I', slutsats: 'S' },
      protectedValues: ['life', 'property'],
    });
    expect(text).toBe(
      'Vad har hänt: Brand\nNuvarande läge: Släckt\nKonsekvenser: Rök\nFakta: F\nInnebörd: I\nSlutsats: S\nSkyddsvärden: life_health, environment_economy',
    );
  });

  it('uses the given (translated) section labels', () => {
    const text = renderSnapshotText(
      { whatHappened: 'Fire', fis: { slutsats: 'Evacuate' } },
      {
        whatHappened: 'What happened',
        current: 'Current',
        consequences: 'Consequences',
        fakta: 'Facts',
        innebord: 'Meaning',
        slutsats: 'Conclusions',
        protectedValues: 'Protected values',
      },
    );
    expect(text).toBe('What happened: Fire\nConclusions: Evacuate');
  });

  it('skips empty sections', () => {
    expect(renderSnapshotText({ current: 'Endast detta' })).toBe(
      'Nuvarande läge: Endast detta',
    );
    expect(renderSnapshotText({})).toBe('');
  });
});

describe('flattenPayload', () => {
  it('flattens nested objects to dotted keys and arrays of scalars to a list', () => {
    expect(
      flattenPayload({
        text: 'Brand',
        count: 3,
        done: false,
        fis: { fakta: 'F', slutsats: 'S' },
        tags: ['a', 'b'],
        empty: null,
        missing: undefined,
      }),
    ).toEqual({
      text: 'Brand',
      count: '3',
      done: 'false',
      'fis.fakta': 'F',
      'fis.slutsats': 'S',
      tags: 'a, b',
    });
  });

  it('serialises arrays of objects as JSON and non-objects as a single value', () => {
    expect(flattenPayload({ pts: [{ x: 1 }] })).toEqual({ pts: '[{"x":1}]' });
    expect(flattenPayload('plain')).toEqual({ '': 'plain' });
    expect(flattenPayload(null)).toEqual({});
  });
});

describe('diffFields', () => {
  it('lists changed, added and removed fields in key order', () => {
    expect(
      diffFields(
        { text: 'A', status: 'open', source: 'radio' },
        { text: 'B', status: 'open', note: 'ny' },
      ),
    ).toEqual([
      { field: 'note', before: null, after: 'ny' },
      { field: 'source', before: 'radio', after: null },
      { field: 'text', before: 'A', after: 'B' },
    ]);
  });

  it('treats a missing side as all fields added', () => {
    expect(diffFields(null, { text: 'A' })).toEqual([{ field: 'text', before: null, after: 'A' }]);
  });
});

describe('differingFields', () => {
  it('returns the fields that differ across any of the payloads', () => {
    expect(
      differingFields([
        { text: 'A', status: 'open', x: 1 },
        { text: 'B', status: 'open', x: 1 },
        { text: 'A', status: 'open', y: 2 },
      ]),
    ).toEqual(['text', 'x', 'y']);
  });

  it('returns nothing for identical payloads', () => {
    expect(differingFields([{ a: 1 }, { a: 1 }])).toEqual([]);
  });
});
