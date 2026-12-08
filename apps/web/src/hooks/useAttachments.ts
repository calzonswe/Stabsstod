// useAttachments — plan.md §5.6 / M28
//
// Attachments: files attached to any entity. The client computes sha256
// (crypto.subtle), queues the bytes in Dexie `blobs`, and creates a normal
// synced `attachment` record. The sync engine uploads queued bytes to
// POST /api/attachments (raw bytes, ?incidentId=&hash=) whenever it has
// synced (sync/blobUpload.ts). The upload status shown here is derived from
// Dexie, so it survives a reload: a queued blob is "waiting to upload", a
// blob with a stored failure (413/403/400) is "failed" with the reason, and
// no blob means uploaded. Downloads use the local copy if there is one,
// otherwise GET /api/attachments/:hash.
//
// Writes go to local Dexie first, then sync (append-only record model).

import { useCallback, useEffect, useState } from 'react';
import {
  newRecord,
  type RecordEnvelope,
  type AttachmentPayload,
} from '@stabsstod/shared';
import type { BlobUploadFailure, LocalStore } from '../localStore.js';
import { pendingBlobsForIncident, uploadPendingBlobs } from '../sync/blobUpload.js';
import { refreshUploadLimitMb } from '../uploadLimit.js';
import { getDeviceId, loadHlcState, saveHlcState } from '../hlcStore.js';

export interface AttachmentView {
  entityId: string;
  functionId: string | null;
  current: RecordEnvelope | null;
  retracted: boolean;
}

export interface UploadStatus {
  hash: string;
  status: 'pending' | 'failed';
  /** Set when status is 'failed': why the server refused the bytes. */
  failure?: BlobUploadFailure;
}

/** The file is larger than the server accepts; nothing was created. */
export class AttachmentTooLargeError extends Error {
  constructor(readonly maxMb: number) {
    super(`file too large: max ${maxMb} MB`);
    this.name = 'AttachmentTooLargeError';
  }
}

/** The bytes are neither local nor obtainable from the server. */
export class AttachmentDownloadError extends Error {
  /** HTTP status, or null for a network error (offline). */
  constructor(readonly status: number | null) {
    super(status === null ? 'download failed: offline' : `download failed: HTTP ${status}`);
    this.name = 'AttachmentDownloadError';
  }
}

export interface UseAttachmentsResult {
  attachments: AttachmentView[];
  uploads: Map<string, UploadStatus>;
  loading: boolean;
  error: string;
  addAttachment: (
    file: File,
    linkedEntityIds: string[],
    functionId: string | null,
  ) => Promise<string | null>; // returns the attachment hash; throws AttachmentTooLargeError
  /** Local copy, else the server. Throws AttachmentDownloadError. */
  getAttachmentBytes: (hash: string) => Promise<ArrayBuffer | undefined>;
  uploadPending: () => Promise<void>;
  retractAttachment: (entityId: string, reason: string) => Promise<void>;
  refresh: () => Promise<void>;
}

// sha256 via Web Crypto API (available in browsers and Node 22+).
async function sha256(data: ArrayBuffer): Promise<string> {
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function useAttachments(
  store: LocalStore | null,
  incidentId: string,
  authorId: string,
): UseAttachmentsResult {
  const [attachments, setAttachments] = useState<AttachmentView[]>([]);
  const [uploads, setUploads] = useState<Map<string, UploadStatus>>(new Map());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const deviceId = getDeviceId();

  const refresh = useCallback(async () => {
    if (!store) return;
    try {
      const records = await store.getRecordsByIncident(incidentId);
      const byEntity = new Map<string, RecordEnvelope[]>();
      for (const r of records) {
        if (r.entityType !== 'attachment') continue;
        const list = byEntity.get(r.entityId) ?? [];
        list.push(r);
        byEntity.set(r.entityId, list);
      }
      const views: AttachmentView[] = [];
      for (const [entityId, entityRecords] of byEntity) {
        const recordsCopy = [...entityRecords];
        recordsCopy.sort(
          (a, b) =>
            (a.createdAtClient ?? '').localeCompare(b.createdAtClient ?? ''),
        );
        const current = recordsCopy[recordsCopy.length - 1];
        views.push({
          entityId,
          current,
          functionId: current?.functionId ?? null,
          retracted: current?.kind === 'retract',
        });
      }
      views.sort(
        (a, b) =>
          ((a.current?.payload as AttachmentPayload | undefined)?.filename ?? '').localeCompare(
            (b.current?.payload as AttachmentPayload | undefined)?.filename ?? '',
          ),
      );
      setAttachments(views);
      const queued = await pendingBlobsForIncident(store, incidentId);
      setUploads(
        new Map(
          queued.map((b): [string, UploadStatus] => [
            b.hash,
            b.failure
              ? { hash: b.hash, status: 'failed', failure: b.failure }
              : { hash: b.hash, status: 'pending' },
          ]),
        ),
      );
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'failed to load attachments');
    } finally {
      setLoading(false);
    }
  }, [store, incidentId]);

  useEffect(() => {
    void refresh();
    if (!store) return;
    // M39: re-query on ingestion. Local writes route through
    // ingestRemoteRecords, so this covers server pulls too.
    return store.subscribe(() => {
      void refresh();
    });
  }, [refresh, store]);

  // ---------------------------------------------------------------------------
  // Upload pending blobs to the server (defined before addAttachment so it
  // can be referenced from addAttachment's callback deps).
  // ---------------------------------------------------------------------------

  // Manual retry ("Försök igen"): also retries items with a stored failure.
  const uploadPending = useCallback(async (): Promise<void> => {
    if (!store) return;
    try {
      await uploadPendingBlobs(store, incidentId, { includeFailed: true });
    } catch (err) {
      console.error('Attachment upload failed:', err);
    }
    await refresh();
  }, [store, incidentId, refresh]);

  // ---------------------------------------------------------------------------
  // Add attachment: compute hash, queue bytes, create record
  // ---------------------------------------------------------------------------

  const addAttachment = useCallback(
    async (
      file: File,
      linkedEntityIds: string[],
      functionId: string | null,
    ): Promise<string | null> => {
      if (!store) return null;
      // Refuse a file the server would refuse (413) before anything is
      // created: otherwise its record would sync to everyone while its
      // bytes could never arrive.
      const maxMb = await refreshUploadLimitMb();
      if (file.size > maxMb * 1024 * 1024) {
        throw new AttachmentTooLargeError(maxMb);
      }
      try {
        const arrayBuffer = await file.arrayBuffer();
        const hash = await sha256(arrayBuffer);

        // Queue the bytes in Dexie blobs (uploaded by the sync engine).
        await store.addBlob(hash, arrayBuffer, incidentId);

        // Create the attachment record (goes to local store + outbox).
        const state = loadHlcState();
        const { record, state: nextState } = newRecord({
          entityId: `attach-${crypto.randomUUID()}`,
          entityType: 'attachment',
          incidentId,
          parentIds: [],
          functionId,
          authorId,
          deviceId,
          schemaVersion: 1,
          payload: {
            filename: file.name,
            mime: file.type || 'application/octet-stream',
            size: arrayBuffer.byteLength,
            hash,
            linkedEntityIds,
          },
          createdAtClient: new Date().toISOString(),
          kind: 'put',
          state,
        });
        saveHlcState(nextState, deviceId);
        await store.addLocalRecord(record);

        await refresh();
        return hash;
      } catch (err) {
        setError(err instanceof Error ? err.message : 'failed to add attachment');
        return null;
      }
    },
    [store, incidentId, authorId, deviceId, refresh],
  );

  // ---------------------------------------------------------------------------
  // Get attachment bytes (for preview/download from local Dexie)
  // ---------------------------------------------------------------------------

  const getAttachmentBytes = useCallback(
    async (hash: string): Promise<ArrayBuffer | undefined> => {
      const local = store ? await store.getBlob(hash) : undefined;
      if (local) return local;
      let res: Response;
      try {
        res = await globalThis.fetch(`/api/attachments/${hash}`, { credentials: 'include' });
      } catch (err) {
        console.warn('Attachment download failed (network):', err);
        throw new AttachmentDownloadError(null);
      }
      if (!res.ok) throw new AttachmentDownloadError(res.status);
      return res.arrayBuffer();
    },
    [store],
  );

  // ---------------------------------------------------------------------------
  // Retract attachment
  // ---------------------------------------------------------------------------

  const retractAttachment = useCallback(
    async (entityId: string, reason: string): Promise<void> => {
      if (!store) return;
      try {
        const records = await store.getRecordsByEntity(entityId);
        const current = records
          .filter((r) => r.kind === 'put')
          .sort(
            (a, b) =>
              (a.createdAtClient ?? '').localeCompare(b.createdAtClient ?? ''),
          )
          .pop();
        if (!current) return;

        const state = loadHlcState();
        const { record, state: nextState } = newRecord({
          entityId,
          entityType: 'attachment',
          incidentId,
          parentIds: [current.id],
          functionId: current.functionId,
          authorId,
          deviceId,
          schemaVersion: 1,
          payload: { reason },
          createdAtClient: new Date().toISOString(),
          kind: 'retract',
          state,
        });
        saveHlcState(nextState, deviceId);
        await store.addLocalRecord(record);
        await refresh();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'failed to retract attachment');
      }
    },
    [store, incidentId, authorId, deviceId, refresh],
  );

  return {
    attachments,
    uploads,
    loading,
    error,
    addAttachment,
    getAttachmentBytes,
    uploadPending,
    retractAttachment,
    refresh,
  };
}
