// Single implementation of time entry/display. Times are stored as ISO UTC and
// shown in the configured display zone (default Europe/Stockholm), 24-hour clock,
// "YYYY-MM-DD HH:mm". Intl only, no date library.
import { useEffect, useSyncExternalStore, useState } from 'react';

export const DEFAULT_TIME_ZONE = 'Europe/Stockholm';
const STORAGE_KEY = 'stabsstod.displayTimeZone';

type Lang = 'sv' | 'en';

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function dtf(tz: string): Intl.DateTimeFormat {
  let f = fmtCache.get(tz);
  if (!f) {
    if (!isValidZone(tz)) {
      console.warn(`invalid time zone "${tz}", using ${DEFAULT_TIME_ZONE}`);
      return dtf(DEFAULT_TIME_ZONE);
    }
    // en-GB + hourCycle h23 gives numeric parts; we assemble the string ourselves.
    f = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    fmtCache.set(tz, f);
  }
  return f;
}

interface Parts {
  y: number;
  mo: number;
  d: number;
  h: number;
  mi: number;
  s: number;
}

function partsAt(ms: number, tz: string): Parts {
  const out: Record<string, number> = {};
  for (const p of dtf(tz).formatToParts(new Date(ms))) {
    if (p.type !== 'literal') out[p.type] = Number(p.value);
  }
  return {
    y: out.year ?? 0,
    mo: out.month ?? 0,
    d: out.day ?? 0,
    h: (out.hour ?? 0) % 24,
    mi: out.minute ?? 0,
    s: out.second ?? 0,
  };
}

const p2 = (n: number) => String(n).padStart(2, '0');

/** Offset (ms) of zone `tz` from UTC at the instant `ms`. */
function offsetAt(ms: number, tz: string): number {
  const p = partsAt(ms, tz);
  const asUtc = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/** ISO UTC -> 'YYYY-MM-DDTHH:mm' wall-clock in tz (for datetime-local inputs). */
export function toDateTimeLocal(isoUtc: string, tz: string = getDisplayTimeZone()): string {
  const ms = new Date(isoUtc).getTime();
  if (Number.isNaN(ms)) return '';
  const p = partsAt(ms, tz);
  return `${p.y}-${p2(p.mo)}-${p2(p.d)}T${p2(p.h)}:${p2(p.mi)}`;
}

/** 'YYYY-MM-DDTHH:mm' wall-clock in tz -> ISO UTC. */
export function fromDateTimeLocal(local: string, tz: string = getDisplayTimeZone()): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(local);
  if (!m) throw new Error(`Invalid datetime-local value: ${local}`);
  const guess = Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, m[6] ? +m[6] : 0);
  let ms = guess - offsetAt(guess, tz);
  // Re-check at the corrected instant (DST edges). Policy:
  //  - spring gap (02:30 does not exist): moves forward, 02:30 -> 01:30Z (03:30 local);
  //  - autumn overlap (02:30 occurs twice): picks the LATER occurrence (CET, +01:00).
  ms = guess - offsetAt(ms, tz);
  return new Date(ms).toISOString();
}

export function formatDateTime(
  isoUtc: string,
  lang: Lang = 'sv',
  tz: string = getDisplayTimeZone(),
): string {
  void lang; // output is deliberately identical in sv and en
  const ms = new Date(isoUtc).getTime();
  if (Number.isNaN(ms)) return '';
  const p = partsAt(ms, tz);
  return `${p.y}-${p2(p.mo)}-${p2(p.d)} ${p2(p.h)}:${p2(p.mi)}`;
}

export function formatTime(
  isoUtc: string,
  lang: Lang = 'sv',
  tz: string = getDisplayTimeZone(),
): string {
  void lang;
  const ms = new Date(isoUtc).getTime();
  if (Number.isNaN(ms)) return '';
  const p = partsAt(ms, tz);
  return `${p2(p.h)}:${p2(p.mi)}`;
}

/** 'HH:mm:ss' for a live clock (accepts a ms timestamp). */
export function formatTimeSeconds(ms: number, tz: string = getDisplayTimeZone()): string {
  const p = partsAt(ms, tz);
  return `${p2(p.h)}:${p2(p.mi)}:${p2(p.s)}`;
}

/** 'YYYY-MM-DD' date in tz. */
export function formatDate(isoUtc: string, tz: string = getDisplayTimeZone()): string {
  return formatDateTime(isoUtc, 'sv', tz).slice(0, 10);
}

// ---- Display time zone: one shared, cached fetch, works offline ----

let currentTz = DEFAULT_TIME_ZONE;
try {
  const stored = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
  if (stored && isValidZone(stored)) currentTz = stored;
} catch {
  // storage unavailable: keep default
}
const listeners = new Set<() => void>();
let fetchStarted = false;
let lastFailureAt = 0;
const RETRY_COOLDOWN_MS = 60_000;

function isValidZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function getDisplayTimeZone(): string {
  return currentTz;
}

export function setDisplayTimeZone(tz: string): void {
  if (!tz || !isValidZone(tz) || tz === currentTz) return;
  currentTz = tz;
  try {
    localStorage.setItem(STORAGE_KEY, tz);
  } catch {
    // ignore
  }
  listeners.forEach((l) => l());
}

function startFetchOnce(): void {
  if (fetchStarted || typeof fetch === 'undefined') return;
  if (Date.now() - lastFailureAt < RETRY_COOLDOWN_MS) return;
  fetchStarted = true;
  void (async () => {
    try {
      const res = await fetch('/api/settings', { credentials: 'include' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const s = (await res.json()) as { timezone?: unknown };
      if (typeof s.timezone === 'string') setDisplayTimeZone(s.timezone);
    } catch (e) {
      // Offline or not logged in yet: keep the cached value, retry after a cooldown.
      console.warn('display time zone: using cached value', e);
      fetchStarted = false;
      lastFailureAt = Date.now();
    }
  })();
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function useDisplayTimeZone(): string {
  useEffect(() => {
    startFetchOnce();
  }, []);
  return useSyncExternalStore(subscribe, getDisplayTimeZone, getDisplayTimeZone);
}

/** Ticking clock (ms since epoch) for elapsed-time counters. */
export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}
