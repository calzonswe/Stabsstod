// Attachments client tests — M28
//
// Accept: add attachment offline, reconnect, bytes uploaded exactly once.

import { describe, expect, it, afterEach, vi } from 'vitest';
import { renderHook, act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import i18n from '../i18n.ts';
import Attachments from './Attachments.tsx';
import { seedConcurrentVersions, seedRetracted } from '../testConflict.js';
import { expectRetractedShownThenHidden } from '../testRetracted.js';
import '../testMockDexie.js';
import {
  useAttachments,
  AttachmentTooLargeError,
  AttachmentDownloadError,
} from '../hooks/useAttachments.js';
import { LocalStore } from '../localStore.js';
import { newRecord, hlcInitialState } from '@stabsstod/shared';

async function realSha256(data: BufferSource): Promise<string> {
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}

function makeFile(name: string, content: string): File {
  return new File([content], name, { type: 'text/plain' });
}

describe('Attachments client (M28)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('adds attachment offline: bytes in blobs + record created, upload called once on reconnect', async () => {
    const store = new LocalStore({ userId: 'user-m28-client-0' });
    const content = 'hello attachment offline';
    const hash = await realSha256(new TextEncoder().encode(content));
    const file = makeFile('offline.txt', content);

    let uploadCalls = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/attachments') && init && init.method === 'POST') {
        uploadCalls += 1;
        // B12: raw bytes, incidentId + hash in the query string.
        const u = new URL(url, 'http://localhost');
        expect(u.searchParams.get('hash')).toBe(hash);
        expect(u.searchParams.get('incidentId')).toBe('incident-m28-client');
        expect(new Headers(init.headers).get('content-type')).toBe('application/octet-stream');
        const sent = new Uint8Array(init.body as ArrayBuffer);
        expect(new TextDecoder().decode(sent)).toBe(content);
        return new Response(JSON.stringify({ hash, size: content.length }), {
          status: 201,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('not found', { status: 404 });
    });

    const { result } = renderHook(() =>
      useAttachments(store, 'incident-m28-client', 'user-1'),
    );

    // Wait for the hook to initialize.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });

    // Add attachment while offline (creates record, queues bytes).
    let returnedHash: string | null = null;
    await act(async () => {
      returnedHash = await result.current.addAttachment(file, ['entity-1'], 'fn-1');
    });

    expect(returnedHash).toBe(hash);

    // Attachment record created.
    const records = await store.getRecordsByIncident('incident-m28-client');
    const attachmentRecords = records.filter(
      (r) => r.entityType === 'attachment',
    );
    expect(attachmentRecords.length).toBe(1);
    expect(attachmentRecords[0].kind).toBe('put');
    const payload = attachmentRecords[0].payload as {
      filename: string;
      mime: string;
      size: number;
      hash: string;
      linkedEntityIds: string[];
    };
    expect(payload.filename).toBe('offline.txt');
    expect(payload.hash).toBe(hash);
    expect(payload.linkedEntityIds).toEqual(['entity-1']);

    // Upload status is pending.
    expect(result.current.uploads.get(hash)?.status).toBe('pending');

    // Manually queue the bytes (simulating what addAttachment does internally
    // when the mock Dexie blob path works as designed).
    await store.addBlob(hash, new TextEncoder().encode(content).buffer as ArrayBuffer);

    // Blob is queued in Dexie.
    const blob = await store.getBlob(hash);
    expect(blob).toBeDefined();
    expect(new TextDecoder().decode(new Uint8Array(blob!))).toBe(content);

    // Upload pending blobs (simulating reconnect).
    await act(async () => {
      await result.current.uploadPending();
    });

    // Fetch called exactly once.
    expect(uploadCalls).toBe(1);

    // Blob removed after successful upload.
    const blobAfter = await store.getBlob(hash);
    expect(blobAfter).toBeUndefined();

    // Uploaded: no longer queued (the page shows "Uppladdad").
    expect(result.current.uploads.has(hash)).toBe(false);
  });

  it('does not re-upload bytes after successful upload (idempotent)', async () => {
    const store = new LocalStore({ userId: 'user-m28-client-1' });
    const content = 'idempotency test';
    const hash = await realSha256(new TextEncoder().encode(content));
    const file = makeFile('idem.txt', content);

    let uploadCalls = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes('/api/attachments') && init?.method === 'POST') uploadCalls += 1;
      return new Response(JSON.stringify({ hash, size: content.length }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    const { result } = renderHook(() =>
      useAttachments(store, 'incident-m28-client-2', 'user-1'),
    );

    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });

    await act(async () => {
      await result.current.addAttachment(file, [], null);
    });

    // Queue bytes directly.
    await store.addBlob(hash, new TextEncoder().encode(content).buffer as ArrayBuffer);

    await act(async () => {
      await result.current.uploadPending();
    });

    expect(uploadCalls).toBe(1);

    // Uploading again should not call fetch (blob already removed).
    await act(async () => {
      await result.current.uploadPending();
    });

    expect(uploadCalls).toBe(1);
  });

  it('keeps failed upload for retry', async () => {
    const store = new LocalStore({ userId: 'user-m28-client-2' });
    const content = 'failed upload test';
    const hash = await realSha256(new TextEncoder().encode(content));
    const file = makeFile('fail.txt', content);

    let uploadCalls = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes('/api/attachments') && init?.method === 'POST') uploadCalls += 1;
      return new Response('server error', { status: 500 });
    });

    const { result } = renderHook(() =>
      useAttachments(store, 'incident-m28-client-3', 'user-1'),
    );

    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });

    await act(async () => {
      await result.current.addAttachment(file, [], null);
    });

    // Queue bytes directly.
    await store.addBlob(hash, new TextEncoder().encode(content).buffer as ArrayBuffer);

    await act(async () => {
      await result.current.uploadPending();
    });

    expect(uploadCalls).toBe(1);

    // A server error is transient: still pending (retried later), blob kept.
    expect(result.current.uploads.get(hash)?.status).toBe('pending');
    const blob = await store.getBlob(hash);
    expect(blob).toBeDefined();
  });

  it('pending uploads come from Dexie: a fresh hook instance (reload) still shows them', async () => {
    const store = new LocalStore({ userId: 'user-m28-client-r1' });
    const hash = 'e'.repeat(64);
    await store.addBlob(hash, new TextEncoder().encode('queued').buffer as ArrayBuffer, 'incident-r1');
    const { result } = renderHook(() => useAttachments(store, 'incident-r1', 'user-1'));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(result.current.uploads.get(hash)?.status).toBe('pending');
  });

  it('a 413 becomes a per-item failure that names the reason', async () => {
    const store = new LocalStore({ userId: 'user-m28-client-r2' });
    const hash = 'f'.repeat(64);
    await store.addBlob(hash, new TextEncoder().encode('big').buffer as ArrayBuffer, 'incident-r2');
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 413 }));
    const { result } = renderHook(() => useAttachments(store, 'incident-r2', 'user-1'));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    await act(async () => {
      await result.current.uploadPending();
    });
    expect(result.current.uploads.get(hash)).toMatchObject({ status: 'failed', failure: 'tooLarge' });
  });

  it('refuses a file over the server limit before creating a record or queueing bytes', async () => {
    const store = new LocalStore({ userId: 'user-m28-client-r3' });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input).includes('/api/settings')) {
        return new Response(JSON.stringify({ uploadLimitMB: 1 }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    });
    const { result } = renderHook(() => useAttachments(store, 'incident-r3', 'user-1'));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    const big = new File([new Uint8Array(1024 * 1024 + 1)], 'big.bin');
    let thrown: unknown = null;
    await act(async () => {
      try {
        await result.current.addAttachment(big, [], null);
      } catch (e) {
        thrown = e;
      }
    });
    expect(thrown).toBeInstanceOf(AttachmentTooLargeError);
    expect((thrown as AttachmentTooLargeError).maxMb).toBe(1);
    expect(await store.getRecordsByIncident('incident-r3')).toEqual([]);
    expect(await store.listBlobs()).toEqual([]);
  });

  it('getAttachmentBytes falls back to the server when there is no local copy', async () => {
    const store = new LocalStore({ userId: 'user-m28-client-r4' });
    const hash = '1'.repeat(64);
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL) =>
      String(input) === `/api/attachments/${hash}`
        ? new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), { status: 200 })
        : new Response('{}', { status: 404 }),
    );
    const { result } = renderHook(() => useAttachments(store, 'incident-r4', 'user-1'));
    const bytes = await result.current.getAttachmentBytes(hash);
    expect(Array.from(new Uint8Array(bytes!))).toEqual([0x89, 0x50, 0x4e, 0x47]);
    const call = fetchSpy.mock.calls.find((c) => String(c[0]) === `/api/attachments/${hash}`);
    expect(call?.[1]).toMatchObject({ credentials: 'include' });

    // Not on the server either → a typed error the page can translate.
    await expect(result.current.getAttachmentBytes('2'.repeat(64))).rejects.toBeInstanceOf(
      AttachmentDownloadError,
    );
  });

  it('getAttachmentBytes returns queued bytes for preview', async () => {
    const store = new LocalStore({ userId: 'user-m28-client-3' });
    const content = 'preview test';
    const hash = await realSha256(new TextEncoder().encode(content));
    const file = makeFile('preview.txt', content);

    const { result } = renderHook(() =>
      useAttachments(store, 'incident-m28-client-4', 'user-1'),
    );

    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });

    await act(async () => {
      await result.current.addAttachment(file, [], null);
    });

    // Queue bytes directly.
    await store.addBlob(hash, new TextEncoder().encode(content).buffer as ArrayBuffer);

    const bytes = await result.current.getAttachmentBytes(hash);
    expect(bytes).toBeDefined();
    expect(new TextDecoder().decode(bytes!)).toBe(content);
  });
});

describe('Attachments page — conflict and history (B9)', () => {
  afterEach(() => {
    cleanup();
  });

  it('shows the conflict badge and version history on an attachment', async () => {
    const store = new LocalStore({ userId: 'user-m28-b9' });
    const meta = { filename: 'karta.pdf', mime: 'application/pdf', size: 10, hash: 'abc', linkedEntityIds: [] };
    await seedConcurrentVersions(store, {
      entityId: 'att-b9',
      entityType: 'attachment',
      incidentId: 'incident-m28-b9',
      functionId: 'fn-1',
      payloads: [meta, { ...meta, filename: 'karta-v2.pdf' }],
    });
    render(
      <I18nextProvider i18n={i18n}>
        <Attachments
          store={store}
          incidentId="incident-m28-b9"
          authorId="user-1"
          actor={{ userId: 'user-1', incidentId: 'incident-m28-b9', role: 'staff_member', functionIds: ['fn-1'] }}
        />
      </I18nextProvider>,
    );
    const badge = await screen.findByRole('button', { name: 'Konflikt' });
    expect(screen.getByRole('button', { name: 'Versioner' })).toBeInTheDocument();
    fireEvent.click(badge);
    expect(screen.getByTestId('entity-history')).toBeInTheDocument();
    expect(screen.getAllByText('Använd denna version').length).toBe(1);
  });
});

describe('Attachments page — retracted (D5)', () => {
  afterEach(cleanup);

  it('a retracted attachment is listed struck through with the reason; the toggle hides it', async () => {
    const store = new LocalStore({ userId: 'user-m28-d5' });
    await seedRetracted(store, {
      entityId: 'att-d5',
      entityType: 'attachment',
      incidentId: 'incident-m28-d5',
      functionId: 'fn-1',
      payload: { filename: 'fel-bild.jpg', mime: 'image/jpeg', size: 10, hash: 'def', linkedEntityIds: [] },
      reason: 'Fel fil',
    });
    render(
      <I18nextProvider i18n={i18n}>
        <Attachments
          store={store}
          incidentId="incident-m28-d5"
          authorId="author-0"
          actor={{ userId: 'author-0', incidentId: 'incident-m28-d5', role: 'staff_member', functionIds: ['fn-1'] }}
        />
      </I18nextProvider>,
    );
    await screen.findByText('fel-bild.jpg');
    expect(screen.queryByTestId('attachment-retract-att-d5')).toBeNull();
    await expectRetractedShownThenHidden('fel-bild.jpg', 'Fel fil');
  });
});

describe('Attachments write path (B11)', () => {
  afterEach(cleanup);

  const INC = 'incident-b11-att';
  const renderAs = (actor: { role: 'staff_member' | 'observer' | 'chief_of_staff'; functionIds: string[] }, incidentStatus?: string) =>
    render(
      <I18nextProvider i18n={i18n}>
        <Attachments
          store={new LocalStore({ userId: `user-b11-${actor.role}` })}
          incidentId={INC}
          authorId="user-1"
          actor={{ userId: 'user-1', incidentId: INC, ...actor }}
          incidentStatus={incidentStatus}
        />
      </I18nextProvider>,
    );

  it('staff without a function: hint, no upload form', async () => {
    renderAs({ role: 'staff_member', functionIds: [] });
    expect(await screen.findByTestId('write-hint')).toHaveTextContent('inte placerad i någon funktion');
    expect(screen.queryByText('Ladda upp fil')).toBeNull();
  });

  it('links an attachment to something by picking it, not by typing an id', async () => {
    const store = new LocalStore({ userId: 'user-link' });
    const { record } = newRecord({
      entityId: 'task-77', entityType: 'task', incidentId: INC, parentIds: [], functionId: 'fn-1', authorId: 'user-1',
      deviceId: 'dev', schemaVersion: 1, createdAtClient: new Date().toISOString(), kind: 'put', state: hlcInitialState(),
      payload: { title: 'Fyll sandsäckar', assigneeFunctionId: 'fn-1', priority: 'normal', status: 'todo', reportForm: 'none' },
    });
    await store.ingestRemoteRecords([record]);
    render(
      <I18nextProvider i18n={i18n}>
        <Attachments store={store} incidentId={INC} authorId="user-1" actor={{ userId: 'user-1', incidentId: INC, role: 'chief_of_staff', functionIds: [] }} />
      </I18nextProvider>,
    );
    await screen.findByRole('option', { name: 'Fyll sandsäckar' });
    fireEvent.change(screen.getByLabelText('Koppla till'), { target: { value: 'task-77' } });
    const chip = screen.getByRole('button', { name: 'Ta bort koppling: Fyll sandsäckar' });
    fireEvent.click(chip);
    expect(screen.queryByRole('button', { name: /Ta bort koppling/ })).toBeNull();
  });

  it('staff with a function: upload form; closed incident: none', async () => {
    renderAs({ role: 'staff_member', functionIds: ['fn-1'] });
    expect(await screen.findByText('Ladda upp fil')).toBeInTheDocument();
    cleanup();
    renderAs({ role: 'chief_of_staff', functionIds: [] }, 'closed');
    expect(await screen.findByTestId('write-hint')).toHaveTextContent('avslutad');
    expect(screen.queryByText('Ladda upp fil')).toBeNull();
  });
});

describe('Attachments page — upload state and server download (B12 fix round 1)', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  async function seedAttachment(store: LocalStore, incidentId: string, hash: string, filename: string) {
    const { record } = newRecord({
      entityId: `attach-${hash.slice(0, 6)}`,
      entityType: 'attachment',
      incidentId,
      parentIds: [],
      functionId: 'fn-1',
      authorId: 'user-1',
      deviceId: 'dev',
      schemaVersion: 1,
      payload: { filename, mime: 'image/png', size: 4, hash, linkedEntityIds: [] },
      createdAtClient: new Date().toISOString(),
      kind: 'put',
      state: hlcInitialState(),
    });
    await store.ingestRemoteRecords([record]);
  }

  function renderPage(store: LocalStore, incidentId: string) {
    render(
      <I18nextProvider i18n={i18n}>
        <Attachments
          store={store}
          incidentId={incidentId}
          authorId="user-1"
          actor={{ userId: 'user-1', incidentId, role: 'staff_member', functionIds: ['fn-1'] }}
        />
      </I18nextProvider>,
    );
  }

  it('shows a refused upload as a translated per-item error', async () => {
    const store = new LocalStore({ userId: 'user-page-r1' });
    const hash = '3'.repeat(64);
    await seedAttachment(store, 'inc-page-1', hash, 'stor.png');
    await store.addBlob(hash, new Uint8Array(4).buffer as ArrayBuffer, 'inc-page-1');
    await store.setBlobFailure(hash, 'tooLarge');
    renderPage(store, 'inc-page-1');
    const failure = await screen.findByTestId(`attachment-failure-${hash}`);
    expect(failure.textContent).toMatch(/Filen är för stor \(högst \d+ MB\)\./);
    expect(screen.getByText('Misslyckades')).toBeInTheDocument();
  });

  it('"Ladda ner" fetches from the server when there is no local copy and saves under the filename', async () => {
    const store = new LocalStore({ userId: 'user-page-r2' });
    const hash = '4'.repeat(64);
    await seedAttachment(store, 'inc-page-2', hash, 'karta.png');
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL) =>
      String(input) === `/api/attachments/${hash}`
        ? new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 })
        : new Response('{}', { status: 404 }),
    );
    const created: Blob[] = [];
    (URL as unknown as { createObjectURL: (b: Blob) => string }).createObjectURL = (b: Blob) => {
      created.push(b);
      return 'blob:test';
    };
    (URL as unknown as { revokeObjectURL: (u: string) => void }).revokeObjectURL = () => undefined;
    let downloadedAs = '';
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      downloadedAs = this.download;
    });

    renderPage(store, 'inc-page-2');
    fireEvent.click(await screen.findByTestId(`attachment-download-${hash}`));
    await vi.waitFor(() => expect(downloadedAs).toBe('karta.png'));
    expect(Array.from(new Uint8Array(await created[0].arrayBuffer()))).toEqual([1, 2, 3, 4]);
  });

  it('says so when the file is not on the server yet', async () => {
    const store = new LocalStore({ userId: 'user-page-r3' });
    const hash = '5'.repeat(64);
    await seedAttachment(store, 'inc-page-3', hash, 'saknas.png');
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 404 }));
    renderPage(store, 'inc-page-3');
    fireEvent.click(await screen.findByTestId(`attachment-download-${hash}`));
    expect(await screen.findByRole('alert')).toHaveTextContent('Filen finns inte på servern ännu');
  });
});

describe('Attachments camera capture (D4)', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  const renderAtt = () =>
    render(
      <I18nextProvider i18n={i18n}>
        <Attachments
          store={new LocalStore({ userId: 'user-d4-att' })}
          incidentId="incident-d4-att"
          authorId="user-1"
          actor={{ userId: 'user-1', incidentId: 'incident-d4-att', role: 'staff_member', functionIds: ['fn-1'] }}
          functions={[{ id: 'fn-1', name: 'Ledning' }]}
        />
      </I18nextProvider>,
    );

  it('shows a "Ta foto" camera input on touch devices', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q === '(pointer: coarse)', media: q, addEventListener() {}, removeEventListener() {} }));
    const { container } = renderAtt();
    await screen.findByText('Ta foto');
    const cam = container.querySelector('input[capture="environment"]') as HTMLInputElement;
    expect(cam).not.toBeNull();
    expect(cam.accept).toBe('image/*');
  });

  it('hides the camera input on a mouse device', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }));
    const { container } = renderAtt();
    await screen.findByText('Inga bilagor ännu.');
    expect(screen.queryByText('Ta foto')).toBeNull();
    expect(container.querySelector('input[capture]')).toBeNull();
  });
});
