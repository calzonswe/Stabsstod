// Content-Security-Policy (CSP: the browser rule that decides which servers
// a page may load from). Strictly self-only, except that the admin may
// configure an online map tile service (Settings → "Online-karttjänst"):
// its origin is then added to img-src and connect-src so MapLibre can fetch
// the tiles (final review I5). Nothing else is ever opened up.
import type { Pool } from 'pg';

/** The origin (https://host[:port]) of an https tile URL template, else null. */
export function tileOriginFrom(value: unknown): string | null {
  if (typeof value !== 'string' || value.trim() === '') return null;
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || !url.hostname) return null;
  // The URL parser allows (and percent-decodes into) characters such as
  // '*', ';' and ',' in host names. In a CSP those would match every host or
  // end the directive and inject a new one (re-review N1). Only plain host
  // names (letters, digits, dots, hyphens) or a bracketed IPv6 literal, with
  // an optional numeric port, are allowed.
  const plainHost = /^[a-z0-9.-]+$/i.test(url.hostname) || /^\[[0-9a-f:.]+\]$/i.test(url.hostname);
  if (!plainHost || !/^\d*$/.test(url.port)) return null;
  return url.origin;
}

export function buildContentSecurityPolicy(tileOrigin: string | null): string {
  const extra = tileOrigin ? ` ${tileOrigin}` : '';
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    `img-src 'self' blob: data:${extra}`, // blob: for attachment previews (URL.createObjectURL)
    "font-src 'self'",
    `connect-src 'self'${extra}`,
    "worker-src 'self' blob:", // service worker + maplibre's inlined tile worker (blob URL)
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'self'",
  ].join('; ');
}

/**
 * The current policy, read from the settings table and cached for a short
 * time (one database read per `ttlMs`, not per response). `invalidate()` is
 * called when an admin saves the settings, so a change applies at once. If
 * the database cannot be read, the strict self-only policy is used.
 */
export function createCspSource(
  pool: Pool,
  ttlMs = 30_000,
  onError: (err: unknown) => void = () => undefined,
): { get(): Promise<string>; invalidate(): void } {
  let cached: { value: string; at: number } | null = null;
  return {
    async get() {
      if (cached && Date.now() - cached.at < ttlMs) return cached.value;
      let value: string;
      try {
        const { rows } = await pool.query("SELECT value FROM settings WHERE key = 'map.onlineTileUrl'");
        value = buildContentSecurityPolicy(tileOriginFrom(rows[0]?.value));
      } catch (err) {
        onError(err);
        value = buildContentSecurityPolicy(null);
      }
      cached = { value, at: Date.now() };
      return value;
    },
    invalidate() {
      cached = null;
    },
  };
}
