// Attachments — plan.md §5.6 / M28
//
// Upload files (any type) to the incident. Files are hashed client-side
// (sha256 via crypto.subtle), queued in Dexie `blobs` while offline, and
// uploaded to POST /api/attachments when connected. Each attachment is a
// versioned record that can be linked to entities via linkedEntityIds.
//
// Permissions (can()): the record's functionId is the author's own function
// (chief/deputy → null). Members of that function upload, chief/deputy any,
// observers see only; retract = author or chief/deputy.

import { useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Actor, AttachmentPayload } from '@stabsstod/shared';
import type { LocalStore } from '../localStore.js';
import { useEntityVersions } from '../hooks/useEntityVersions.js';
import {
  useAttachments,
  AttachmentDownloadError,
  AttachmentTooLargeError,
  type AttachmentView,
} from '../hooks/useAttachments.js';
import { cachedUploadLimitMb } from '../uploadLimit.js';
import { Dialog } from '../components/Dialog.js';
import { EntityActions } from '../components/EntityActions.js';
import { ErrorNotice } from '../components/ErrorNotice.js';
import { resolvePermissions } from '../entityPermissions.js';
import { canRetractEntity, entityOf, useWriteTarget } from '../writeContext.js';
import { FunctionPicker, WriteHint } from '../components/WriteControls.js';
import { LINKABLE_TYPES, shortTitle, useLinkTargets } from '../linkTargets.js';
import { withRetractions } from '../conflictVisibility.js';
import { RetractedNote, RETRACTED_TEXT, ShowRetractedToggle, useShowRetracted } from '../components/Retracted.js';

const ATTACHMENT_TYPES = ['attachment'] as const;

export interface AttachmentsProps {
  store: LocalStore | null;
  incidentId: string;
  authorId: string;
  actor: Actor | null;
  /** Incident status: a closed incident is read-only (plan.md §7 / M36). */
  incidentStatus?: string;
  /** Incident functions (names for the function picker). */
  functions?: { id: string; name: string }[];
}

/** Touch devices (phones/tablets) get a "Ta foto" camera input (plan.md §5.6). */
function isTouchDevice(): boolean {
  return typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches;
}

const MAX_PREVIEW = 10 * 1024 * 1024; // 10 MB preview limit

function mimeIsImage(mime: string): boolean {
  return mime.startsWith('image/');
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} kB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function Attachments({
  store,
  incidentId,
  authorId,
  actor,
  incidentStatus,
  functions,
}: AttachmentsProps) {
  const { t } = useTranslation();
  const {
    attachments,
    uploads,
    loading,
    error,
    addAttachment,
    getAttachmentBytes,
    uploadPending,
    retractAttachment,
    refresh,
  } = useAttachments(store, incidentId, authorId);
  // B9: heads/history for conflict badge + version history. An attachment's
  // file bytes are immutable (content hash); versions differ in metadata.
  const versions = useEntityVersions(store, incidentId, ATTACHMENT_TYPES);
  const fieldLabels = useMemo(
    () => ({
      filename: t('attachments.col.name'),
      mime: t('attachments.col.mime'),
      size: t('attachments.col.size'),
      hash: t('attachments.field.hash'),
      linkedEntityIds: t('attachments.field.linked'),
    }),
    [t],
  );

  const [file, setFile] = useState<File | null>(null);
  const [retractFor, setRetractFor] = useState<string | null>(null);
  const [retractReason, setRetractReason] = useState('');
  const [linkedEntityIds, setLinkedEntityIds] = useState<string[]>([]);
  const linkTargets = useLinkTargets(store, incidentId);
  const linkTitle = (id: string) =>
    linkTargets.find((l) => l.entityId === id)?.title ?? t('attachments.unknownLink');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  // Download/preview problems (shown above the table, also to observers).
  const [downloadErr, setDownloadErr] = useState('');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const previewUrlRef = useRef<string | null>(null);

  // The record's functionId is the author's own function (chief/deputy →
  // whole incident, or a picked function). B11: decided with the same check
  // the server runs on push.
  const target = useWriteTarget(actor, 'attachment', incidentStatus);
  const myFunctionId = target.functionId;
  const canUpload = target.canWrite;

  // D5 (§5.2): retracted attachments are listed struck through with the
  // reason unless toggled off; a retraction in conflict stays visible (B9).
  const [showRetracted, setShowRetracted] = useShowRetracted();
  const live = useMemo(
    () =>
      withRetractions(attachments, (id) => versions.get(id), showRetracted).filter(
        (a) => a.current,
      ),
    [attachments, versions, showRetracted],
  );

  const canRetract = (view: AttachmentView): boolean =>
    canRetractEntity(
      actor,
      'attachment',
      versions.get(view.entityId) ?? entityOf(view),
      incidentStatus,
    );

  const handleFileChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const f = e.target.files?.[0] ?? null;
      // Clear both inputs so picking the same file/photo again fires onChange;
      // the chosen file lives in state (shown below the file input).
      e.target.value = '';
      setFile(f);
      setErr('');
      if (f) {
        // Revoke previous preview URL.
        if (previewUrlRef.current) {
          URL.revokeObjectURL(previewUrlRef.current);
          previewUrlRef.current = null;
        }
        setPreviewUrl(null);
        if (mimeIsImage(f.type) && f.size <= MAX_PREVIEW) {
          const url = URL.createObjectURL(f);
          previewUrlRef.current = url;
          setPreviewUrl(url);
        }
      }
    },
    [],
  );

  const handleUpload = useCallback(async () => {
    if (!file) return;
    setBusy(true);
    setErr('');
    try {
      let hash: string | null;
      try {
        hash = await addAttachment(file, linkedEntityIds, myFunctionId);
      } catch (e) {
        if (e instanceof AttachmentTooLargeError) {
          setErr(t('attachments.error.tooLarge', { max: e.maxMb }));
          return;
        }
        throw e;
      }
      if (hash) {
        setFile(null);
        setLinkedEntityIds([]);
        setPreviewUrl(null);
        if (previewUrlRef.current) {
          URL.revokeObjectURL(previewUrlRef.current);
          previewUrlRef.current = null;
        }
      }
    } finally {
      setBusy(false);
    }
  }, [file, linkedEntityIds, myFunctionId, addAttachment, t]);

  /** Local copy or the server; a translated message when neither works. */
  const fetchBytes = useCallback(
    async (hash: string): Promise<ArrayBuffer | undefined> => {
      setDownloadErr('');
      try {
        return await getAttachmentBytes(hash);
      } catch (e) {
        if (e instanceof AttachmentDownloadError) {
          setDownloadErr(
            t(e.status === 404 ? 'attachments.error.notOnServer' : 'attachments.error.download'),
          );
          return undefined;
        }
        throw e;
      }
    },
    [getAttachmentBytes, t],
  );

  const handleDownload = useCallback(
    async (payload: AttachmentPayload) => {
      const bytes = await fetchBytes(payload.hash);
      if (!bytes) return;
      const blob = new Blob([bytes], { type: payload.mime || 'application/octet-stream' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = payload.filename || 'attachment';
      document.body.appendChild(a);
      a.click();
      a.remove();
      // Revoke after the browser has picked the download up.
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
    [fetchBytes],
  );

  const handleRetract = useCallback(async () => {
    if (!retractFor || !retractReason.trim()) return;
    await retractAttachment(retractFor, retractReason.trim());
    setRetractFor(null);
    setRetractReason('');
  }, [retractAttachment, retractFor, retractReason]);

  if (loading) {
    return <div className="text-center py-6 text-slate-500">{t('attachments.loading')}</div>;
  }

  if (error) {
    return <ErrorNotice message={error} onRetry={() => void refresh()} />;
  }

  return (
    <div className="space-y-4">
      <WriteHint reason={target.blockReason} />
      {/* Upload form */}
      {canUpload && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleUpload();
          }}
          className="bg-white border border-slate-200 rounded-lg shadow-sm p-4"
        >
          <h3 className="text-lg font-semibold text-slate-900 mb-2">
            {t('attachments.create')}
          </h3>
          <FunctionPicker
            options={target.options}
            value={target.functionId}
            onChange={target.setFunctionId}
            functions={functions}
          />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className="text-sm text-slate-700">
                {t('attachments.file')}
              </span>
              <input
                type="file"
                accept="image/*,.pdf,.doc,.docx,.txt"
                onChange={handleFileChange}
                disabled={busy}
                className="border border-slate-300 rounded px-2 py-1 text-sm"
              />
              {file && (
                <div className="text-xs text-slate-500 mt-1">
                  {file.name} · {formatSize(file.size)}
                </div>
              )}
            </label>
            {isTouchDevice() && (
              // Same handler and same upload path (addAttachment) as the file input.
              <label className="flex flex-col gap-1">
                <span className="text-sm text-slate-700">{t('attachments.takePhoto')}</span>
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={handleFileChange}
                  disabled={busy}
                  className="border border-slate-300 rounded px-2 py-1 text-sm"
                />
              </label>
            )}
            <div className="flex flex-col gap-1">
              <label htmlFor="attachment-link" className="text-sm text-slate-700">
                {t('attachments.linkTo')}
              </label>
              <select
                id="attachment-link"
                value=""
                onChange={(e) => setLinkedEntityIds((ids) => [...ids, e.target.value])}
                className="border border-slate-300 rounded px-2 py-1 text-sm bg-white"
              >
                <option value="">{t('attachments.linkPick')}</option>
                {LINKABLE_TYPES.map((type) => {
                  const options = linkTargets.filter(
                    (l) =>
                      l.type === type && !l.retracted && !linkedEntityIds.includes(l.entityId),
                  );
                  return options.length === 0 ? null : (
                    <optgroup key={type} label={t(`linkType.${type}`)}>
                      {options.map((l) => (
                        <option key={l.entityId} value={l.entityId}>
                          {shortTitle(l.title)}
                        </option>
                      ))}
                    </optgroup>
                  );
                })}
              </select>
              {linkedEntityIds.length > 0 && (
                <ul className="flex flex-wrap gap-1">
                  {linkedEntityIds.map((id) => (
                    <li key={id}>
                      <button
                        type="button"
                        onClick={() => setLinkedEntityIds((ids) => ids.filter((x) => x !== id))}
                        aria-label={t('attachments.unlink', { title: linkTitle(id) })}
                        className="rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-700 hover:bg-slate-200"
                      >
                        {shortTitle(linkTitle(id), 40)} ✕
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
          {previewUrl && (
            <div className="mt-2">
              <img
                src={previewUrl}
                alt="preview"
                className="max-h-48 max-w-auto rounded border border-slate-200"
              />
            </div>
          )}
          {err && <div className="text-sm text-red-700 mt-1">{err}</div>}
          <div className="mt-2">
            <button
              type="submit"
              disabled={busy || !file}
              className="text-sm bg-emerald-700 text-white rounded px-3 py-1.5 disabled:opacity-50"
            >
              {busy ? t('attachments.form.saving') : t('attachments.form.save')}
            </button>
          </div>
        </form>
      )}

      {/* Attachment list */}
      {downloadErr && (
        <div role="alert" className="text-sm text-red-700">
          {downloadErr}
        </div>
      )}
      <ShowRetractedToggle value={showRetracted} onChange={setShowRetracted} />
      {live.length === 0 ? (
        <div className="text-sm text-slate-500">{t('attachments.empty')}</div>
      ) : (
        <table className="w-full text-sm border-collapse">
          <thead>
            <tr className="text-slate-500 border-b border-slate-200">
              <th scope="col" className="text-left pb-2">{t('attachments.col.name')}</th>
              <th scope="col" className="text-left pb-2">{t('attachments.col.mime')}</th>
              <th scope="col" className="text-left pb-2">{t('attachments.col.size')}</th>
              <th scope="col" className="text-left pb-2">{t('attachments.col.status')}</th>
              <th scope="col" className="text-left pb-2">{t('attachments.col.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {live.map((view) => {
              const payload = view.current!.payload as AttachmentPayload;
              const hash = payload.hash;
              const upload = uploads.get(hash);
              const uploadStatus = upload?.status ?? 'uploaded';
              const retractable = !view.retracted && canRetract(view);

              return (
                <tr
                  key={view.entityId}
                  className="border-b border-slate-100"
                >
                  <td className="py-2 text-slate-800">
                    <span className={view.retracted ? RETRACTED_TEXT : ''}>{payload.filename}</span>
                    {view.retracted && (
                      <div>
                        <RetractedNote reason={view.retractReason} />
                      </div>
                    )}
                    {payload.linkedEntityIds.length > 0 && (
                      <div className="text-xs text-slate-500">
                        {t('attachments.field.linked')}:{' '}
                        {payload.linkedEntityIds.map((id) => shortTitle(linkTitle(id), 60)).join(', ')}
                      </div>
                    )}
                    {(() => {
                      const v = versions.get(view.entityId);
                      return v ? (
                        <div>
                          <EntityActions
                            entity={v}
                            fieldLabels={fieldLabels}
                            {...resolvePermissions(actor, v, { incidentStatus })}
                            store={store}
                            actorUserId={authorId}
                          />
                        </div>
                      ) : null;
                    })()}
                  </td>
                  <td className="py-2 text-slate-700">{payload.mime}</td>
                  <td className="py-2 text-slate-700">
                    {formatSize(payload.size)}
                  </td>
                  <td className="py-2">
                    <span
                      className={`inline-block px-2 py-0.5 rounded text-xs font-medium ${
                        uploadStatus === 'pending'
                          ? 'bg-amber-100 text-amber-700'
                          : uploadStatus === 'uploaded'
                            ? 'bg-emerald-100 text-emerald-700'
                            : 'bg-red-100 text-red-700'
                      }`}
                    >
                      {t(`attachments.status.${uploadStatus}`)}
                    </span>
                    {upload?.failure && (
                      <div className="text-xs text-red-600 mt-1" data-testid={`attachment-failure-${hash}`}>
                        {t(`attachments.error.${upload.failure}`, { max: cachedUploadLimitMb() })}
                      </div>
                    )}
                  </td>
                  <td className="py-2">
                    <div className="flex gap-1">
                      <button
                        type="button"
                        onClick={() => void handleDownload(payload)}
                        data-testid={`attachment-download-${hash}`}
                        className="text-xs bg-slate-700 text-white rounded px-2 py-0.5"
                      >
                        {t('attachments.download')}
                      </button>
                      {mimeIsImage(payload.mime) && payload.size <= MAX_PREVIEW && (
                        <button
                          type="button"
                          onClick={() => {
                            void fetchBytes(hash).then((bytes) => {
                              if (!bytes) return;
                              const blob = new Blob([bytes], { type: payload.mime });
                              const url = URL.createObjectURL(blob);
                              window.open(url, '_blank');
                            });
                          }}
                          data-testid={`attachment-preview-${hash}`}
                          className="text-xs text-slate-600 border border-slate-300 rounded px-2 py-0.5"
                        >
                          {t('attachments.preview')}
                        </button>
                      )}
                      {retractable && (
                        <button
                          type="button"
                          onClick={() => {
                            setRetractFor(view.entityId);
                            setRetractReason('');
                          }}
                          data-testid={`attachment-retract-${view.entityId}`}
                          className="text-xs text-red-700 border border-red-300 rounded px-2 py-0.5"
                        >
                          {t('attachments.remove')}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      {/* Retry upload button */}
      {uploads.size > 0 && (
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => void uploadPending()}
            className="text-sm text-slate-600 hover:text-slate-900"
          >
            {t('attachments.retry')}
          </button>
        </div>
      )}

      {/* Retract dialog */}
      {retractFor && (
        <Dialog title={t('attachments.retract.title')} onClose={() => setRetractFor(null)}>
          <div className="space-y-3">
            <input
              type="text"
              value={retractReason}
              onChange={(e) => setRetractReason(e.target.value)}
              placeholder={t('attachments.retract.reason')}
              aria-label={t('attachments.retract.reason')}
              className="w-full px-3 py-2 border border-slate-300 rounded text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setRetractFor(null)}
                className="px-3 py-1.5 text-sm border border-slate-300 rounded hover:bg-slate-50"
              >
                {t('attachments.retract.cancel')}
              </button>
              <button
                onClick={() => void handleRetract()}
                disabled={!retractReason.trim()}
                className="px-3 py-1.5 text-sm bg-red-600 text-white rounded hover:bg-red-700 disabled:opacity-50"
              >
                {t('attachments.retract.confirm')}
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
}
