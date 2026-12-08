// B3: real sync status badge and "Sync problems" panel.
import '../testMockDexie.js';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { EntityType, newRecord, hlcInitialState } from '@stabsstod/shared';
import i18n from '../i18n.ts';
import { LocalStore } from '../localStore.js';
import type { SyncStatus } from '../syncEngine.js';
import { IncidentSyncContext, type IncidentSync } from './IncidentSyncProvider.js';
import { SyncStatusBadge } from './SyncStatusBadge.js';

let store: LocalStore;
const syncNow = vi.fn(async () => {});
const retryRejected = vi.fn(async () => {});

function renderBadge(status: SyncStatus) {
  const value: IncidentSync = { incidentId: 'inc-1', store, status, syncNow, retryRejected };
  return render(
    <I18nextProvider i18n={i18n}>
      <IncidentSyncContext.Provider value={value}>
        <SyncStatusBadge />
      </IncidentSyncContext.Provider>
    </I18nextProvider>,
  );
}

describe('SyncStatusBadge (B3)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv');
    store = new LocalStore({ userId: `u-${Math.random()}` });
    syncNow.mockClear();
    retryRejected.mockClear();
  });
  afterEach(() => cleanup());

  it('shows "Synkad" with a green dot when synced', () => {
    renderBadge({ state: 'synced', pendingCount: 0, problemCount: 0 });
    expect(screen.getByText('Synkad')).toBeTruthy();
    expect(screen.getByTestId('sync-dot').className).toContain('bg-green-500');
  });

  it('shows pending count with an amber dot', () => {
    renderBadge({ state: 'syncing', pendingCount: 3, problemCount: 0 });
    expect(screen.getByText('3 väntar på synk')).toBeTruthy();
    expect(screen.getByTestId('sync-dot').className).toContain('bg-amber-500');
  });

  it('shows offline with a grey dot', () => {
    renderBadge({ state: 'offline', pendingCount: 3, problemCount: 0 });
    expect(screen.getByText('Offline – 3 sparade lokalt')).toBeTruthy();
    expect(screen.getByTestId('sync-dot').className).toContain('bg-slate-400');
  });

  it('shows the error state', () => {
    renderBadge({ state: 'error', pendingCount: 2, problemCount: 0 });
    expect(screen.getByText('Synkfel – 2 väntar')).toBeTruthy();
    expect(screen.getByTestId('sync-dot').className).toContain('bg-red-500');
  });

  it('lists rejected records in a panel and retries them', async () => {
    const { record: rec } = newRecord({
      entityId: 'e-1',
      entityType: EntityType.mission,
      incidentId: 'inc-1',
      parentIds: [],
      functionId: null,
      authorId: 'u1',
      deviceId: 'd1',
      schemaVersion: 1,
      payload: { content: 'x', issuedBy: 'u' },
      createdAtClient: new Date().toISOString(),
      kind: 'put',
      state: hlcInitialState(),
    });
    await store.addLocalRecord(rec);
    await store.markOutboxRejected(rec.id, 'schema invalid');

    renderBadge({ state: 'problems', pendingCount: 0, problemCount: 1 });
    const btn = screen.getByRole('button', { name: '1 synkproblem' });
    expect(btn.className).toContain('text-red');
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(btn);
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('dialog', { name: 'Synkproblem' })).toBeTruthy();

    expect(screen.getByText('Synkproblem')).toBeTruthy();
    expect(
      screen.getByText(
        'Dessa ändringar godtogs inte av servern. De finns kvar på den här enheten.',
      ),
    ).toBeTruthy();
    await waitFor(() => expect(screen.getByText('schema invalid')).toBeTruthy());
    expect(screen.getByText('mission')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Försök igen' }));
    expect(retryRejected).toHaveBeenCalledTimes(1);
  });

  it('closes the panel with the Stäng button and with Escape', async () => {
    renderBadge({ state: 'problems', pendingCount: 0, problemCount: 1 });
    const btn = screen.getByRole('button', { name: '1 synkproblem' });
    fireEvent.click(btn);
    fireEvent.click(screen.getByRole('button', { name: 'Stäng' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(btn);
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('lists only this incident\'s rejected records (B13 fix round 1)', async () => {
    const mk = (entityId: string, incidentId: string) =>
      newRecord({
        entityId,
        entityType: EntityType.mission,
        incidentId,
        parentIds: [],
        functionId: null,
        authorId: 'u1',
        deviceId: 'd1',
        schemaVersion: 1,
        payload: { content: 'x', issuedBy: 'u' },
        createdAtClient: new Date().toISOString(),
        kind: 'put',
        state: hlcInitialState(),
      }).record;
    const own = mk('e-own', 'inc-1');
    const other = mk('e-other', 'inc-other');
    await store.addLocalRecord(own);
    await store.addLocalRecord(other);
    await store.markOutboxRejected(own.id, 'own reason');
    await store.markOutboxRejected(other.id, 'other reason');

    renderBadge({ state: 'problems', pendingCount: 0, problemCount: 1 });
    fireEvent.click(screen.getByRole('button', { name: '1 synkproblem' }));
    await waitFor(() => expect(screen.getByText('own reason')).toBeTruthy());
    expect(screen.queryByText('other reason')).toBeNull();
  });
});
