// Upload size limit as the server enforces it (B12 fix round 1).
//
// GET /api/settings reports `uploadLimitMB` (the admin setting capped by the
// server's MAX_UPLOAD_MB). The last value seen is kept in localStorage so the
// check also works offline; before the first successful fetch the default is
// the server default, 25 MB.

const KEY = 'stabsstod-uploadLimitMB';
export const DEFAULT_UPLOAD_LIMIT_MB = 25;

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function cachedUploadLimitMb(): number {
  const raw = Number(storage()?.getItem(KEY));
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_UPLOAD_LIMIT_MB;
}

/** Ask the server for the current limit; fall back to the cached value. */
export async function refreshUploadLimitMb(): Promise<number> {
  try {
    const res = await globalThis.fetch('/api/settings', { credentials: 'include' });
    if (res.ok) {
      const body = (await res.json()) as { uploadLimitMB?: unknown };
      const limit = Number(body.uploadLimitMB);
      if (Number.isFinite(limit) && limit > 0) {
        storage()?.setItem(KEY, String(limit));
        return limit;
      }
    }
  } catch (err) {
    console.warn('Upload limit: using cached value (offline?)', err);
  }
  return cachedUploadLimitMb();
}
