// Attachment byte upload queue — plan.md §5.6, B12 fix round 1.
//
// The bytes of an attachment are queued in Dexie `blobs` (they survive a
// reload) and uploaded with POST /api/attachments?incidentId=&hash= (raw
// body). The queue is driven by the sync engine: after every successful sync
// (start, reconnect/online, SSE, local writes, periodic) it calls
// uploadPendingBlobs, and retries transient failures with backoff.
//
// Outcomes per blob:
//   201/200      → uploaded, blob removed from Dexie
//   413          → failure 'tooLarge'  (stored; not retried automatically)
//   403          → failure 'forbidden' (stored; not retried automatically)
//   400          → failure 'rejected'  (hash mismatch etc.; not retried)
//   401          → stop, the session expired (the sync engine handles re-login)
//   other / network error → stays pending, retried later

import type { AttachmentPayload } from '@stabsstod/shared';
import type { BlobInfo, BlobUploadFailure, LocalStore } from '../localStore.js';

export interface UploadRunResult {
  uploaded: number;
  transientFailures: number;
  unauthorized: boolean;
}

// One upload per hash at a time, across every caller (engine and the
// manual "Försök igen" button) in this tab.
const inFlight = new Set<string>();

/**
 * The queued blobs that belong to this incident. Rows from before B12 have
 * no incidentId: they belong to the incident whose attachment record carries
 * the hash.
 */
export async function pendingBlobsForIncident(
  store: LocalStore,
  incidentId: string,
): Promise<BlobInfo[]> {
  const blobs = await store.listBlobs();
  if (blobs.length === 0) return [];
  let legacyHashes: Set<string> | null = null;
  const result: BlobInfo[] = [];
  for (const b of blobs) {
    if (b.incidentId !== undefined && b.incidentId !== null) {
      if (b.incidentId === incidentId) result.push(b);
      continue;
    }
    if (legacyHashes === null) {
      const records = await store.getRecordsByIncident(incidentId);
      legacyHashes = new Set(
        records
          .filter((r) => r.entityType === 'attachment' && r.kind === 'put')
          .map((r) => (r.payload as AttachmentPayload | undefined)?.hash)
          .filter((h): h is string => typeof h === 'string'),
      );
    }
    if (legacyHashes.has(b.hash)) result.push(b);
  }
  return result;
}

function failureFor(status: number): BlobUploadFailure | null {
  if (status === 413) return 'tooLarge';
  if (status === 403) return 'forbidden';
  if (status === 400) return 'rejected';
  return null;
}

/**
 * Upload this incident's pending blobs. Blobs with a stored failure are
 * skipped unless includeFailed (the manual retry), which clears the failure
 * and tries again.
 */
export async function uploadPendingBlobs(
  store: LocalStore,
  incidentId: string,
  opts: { baseUrl?: string; includeFailed?: boolean } = {},
): Promise<UploadRunResult> {
  const result: UploadRunResult = { uploaded: 0, transientFailures: 0, unauthorized: false };
  const pending = await pendingBlobsForIncident(store, incidentId);
  for (const blob of pending) {
    if (blob.failure && !opts.includeFailed) continue;
    if (inFlight.has(blob.hash)) continue;
    inFlight.add(blob.hash);
    try {
      if (blob.failure) await store.setBlobFailure(blob.hash, null);
      const data = await store.getBlob(blob.hash);
      if (!data) continue; // removed meanwhile (uploaded by another run)
      const qs = new URLSearchParams({ incidentId, hash: blob.hash });
      let res: Response;
      try {
        res = await globalThis.fetch(`${opts.baseUrl ?? ''}/api/attachments?${qs.toString()}`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'content-type': 'application/octet-stream' },
          body: data, // the ArrayBuffer from the queue, sent as-is
        });
      } catch (err) {
        console.warn(`Attachment upload ${blob.hash} failed (network), will retry:`, err);
        result.transientFailures += 1;
        continue;
      }
      if (res.ok) {
        await store.removeBlob(blob.hash);
        result.uploaded += 1;
        continue;
      }
      if (res.status === 401) {
        result.unauthorized = true;
        break;
      }
      const failure = failureFor(res.status);
      if (failure) {
        console.error(`Attachment upload ${blob.hash} refused: HTTP ${res.status} (${failure})`);
        await store.setBlobFailure(blob.hash, failure);
      } else {
        console.warn(`Attachment upload ${blob.hash} failed: HTTP ${res.status}, will retry`);
        result.transientFailures += 1;
      }
    } finally {
      inFlight.delete(blob.hash);
    }
  }
  return result;
}
