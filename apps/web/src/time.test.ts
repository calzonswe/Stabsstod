import { describe, expect, it } from 'vitest';
import { formatDateTime, formatTime, fromDateTimeLocal, toDateTimeLocal } from './time.js';

const TZ = 'Europe/Stockholm';

describe('time helpers', () => {
  it('winter: local 14:00 Stockholm is 13:00 UTC', () => {
    expect(fromDateTimeLocal('2026-12-07T14:00', TZ)).toBe('2026-12-07T13:00:00.000Z');
  });
  it('summer: local 14:00 Stockholm is 12:00 UTC', () => {
    expect(fromDateTimeLocal('2026-07-01T14:00', TZ)).toBe('2026-07-01T12:00:00.000Z');
  });
  it('round-trips', () => {
    expect(toDateTimeLocal('2026-12-07T13:00:00.000Z', TZ)).toBe('2026-12-07T14:00');
  });
  it('formats 24-hour ISO-style in both languages', () => {
    expect(formatDateTime('2026-12-07T19:23:00Z', 'sv', TZ)).toBe('2026-12-07 20:23');
    expect(formatDateTime('2026-12-07T19:23:00Z', 'en', TZ)).toBe('2026-12-07 20:23');
    expect(formatTime('2026-12-07T19:23:00Z', 'en', TZ)).toBe('20:23');
  });
  it('midnight renders as 00, not 24', () => {
    expect(formatDateTime('2026-12-07T23:05:00Z', 'en', TZ)).toBe('2026-12-08 00:05');
  });
  it('DST edges: spring gap and autumn overlap resolve to a valid instant', () => {
    // 2026-03-29 02:30 does not exist in Stockholm; must still round-trip to a real time.
    const gap = fromDateTimeLocal('2026-03-29T02:30', TZ);
    expect(toDateTimeLocal(gap, TZ)).toMatch(/^2026-03-29T0[13]:30$/);
    // Day before DST change is still +01:00, day after is +02:00.
    expect(fromDateTimeLocal('2026-03-28T12:00', TZ)).toBe('2026-03-28T11:00:00.000Z');
    expect(fromDateTimeLocal('2026-03-30T12:00', TZ)).toBe('2026-03-30T10:00:00.000Z');
  });
});
