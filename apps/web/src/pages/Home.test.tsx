// Home page: my incidents, my tasks and decisions waiting for me, from the
// records on this device (so it works offline too).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router-dom';
import { newRecord, type EntityType } from '@stabsstod/shared';
import 'fake-indexeddb/auto'; // the page opens its own handle to the same database
import i18n from '../i18n.ts';
import { LocalStore } from '../localStore.js';
import { getDeviceId, loadHlcState, saveHlcState } from '../hlcStore.js';
import { AuthProvider } from '../contexts/AuthContext.js';
import Home from './Home.tsx';

async function seed(userId: string, incidentId: string, entityType: EntityType, payload: unknown) {
  const { record, state } = newRecord({
    entityId: crypto.randomUUID(),
    entityType,
    incidentId,
    parentIds: [],
    functionId: null,
    authorId: 'x',
    deviceId: getDeviceId(),
    schemaVersion: 1,
    payload,
    createdAtClient: new Date().toISOString(),
    kind: 'put',
    state: loadHlcState(),
  });
  saveHlcState(state, getDeviceId());
  await new LocalStore({ userId }).ingestRemoteRecords([record]);
}

function renderHome(userId: string, incidents: unknown[] | 'offline', pulled: unknown[] = []) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url === '/api/incidents' && incidents === 'offline') throw new TypeError('offline');
      if (url.includes('/api/sync/pull')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ records: pulled, nextSince: 1, hasMore: false }),
        };
      }
      const body =
        url === '/api/auth/me'
          ? { user: { id: userId, username: 'u', role: 'user', mustChangePassword: false } }
          : { incidents };
      return { ok: true, status: 200, json: async () => body };
    }),
  );
  render(
    <I18nextProvider i18n={i18n}>
      <AuthProvider>
        <MemoryRouter>
          <Home />
        </MemoryRouter>
      </AuthProvider>
    </I18nextProvider>,
  );
}
const inc = (id: string, name: string, role: string, status = 'active') => ({
  id,
  name,
  role,
  status,
  type: null,
  startedAt: null,
  createdAt: '2026-01-01T00:00:00Z',
});
const section = async (title: string) =>
  (await screen.findByRole('heading', { name: title })).closest('section')!;

describe('Home', () => {
  afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  it('lists my open incidents with a link to where my role starts', async () => {
    renderHome('home-1', [
      inc('i1', 'Vårflod', 'chief_of_staff'),
      inc('i2', 'Skogsbrand', 'staff_member'),
      inc('i3', 'Gammal', 'staff_member', 'closed'),
    ]);
    const s = await section('Dina insatser');
    expect(await within(s).findByRole('link', { name: 'Vårflod' })).toHaveAttribute(
      'href',
      '/incidents/i1/dashboard',
    );
    expect(within(s).getByRole('link', { name: 'Skogsbrand' })).toHaveAttribute(
      'href',
      '/incidents/i2/home',
    );
    expect(within(s).queryByText('Gammal')).toBeNull();
  });

  it('shows my tasks and, for a decision maker, the decisions that wait', async () => {
    await seed('home-2', 'i1', 'task', {
      title: 'Ring kommunen',
      assigneeUserId: 'home-2',
      assigneeFunctionId: 'f',
      priority: 'normal',
      status: 'todo',
      reportForm: 'none',
    });
    await seed('home-2', 'i1', 'decision_request', {
      question: 'Utrymma Björkforsen?',
      options: [],
      status: 'open',
    });
    renderHome('home-2', [inc('i1', 'Vårflod', 'decision_maker')]);
    const tasks = await section('Mina uppgifter');
    expect(await within(tasks).findByRole('link', { name: /Ring kommunen/ })).toHaveAttribute(
      'href',
      '/incidents/i1?tab=coordination',
    );
    const attention = await section('Kräver min uppmärksamhet');
    expect(within(attention).getByRole('link', { name: /Utrymma Björkforsen/ })).toHaveAttribute(
      'href',
      '/incidents/i1?tab=direction',
    );
  });

  it('fetches incidents that were never opened on this device', async () => {
    const { record } = newRecord({
      entityId: 'dr-remote',
      entityType: 'decision_request',
      incidentId: 'i7',
      parentIds: [],
      functionId: null,
      authorId: 'x',
      deviceId: 'other',
      schemaVersion: 1,
      createdAtClient: new Date().toISOString(),
      kind: 'put',
      payload: { question: 'Stänga skolan?', options: [], status: 'open' },
      state: loadHlcState(),
    });
    renderHome('home-5', [inc('i7', 'Ny insats', 'decision_maker')], [record]);
    expect(await screen.findByRole('link', { name: /Stänga skolan/ })).toBeInTheDocument();
  });

  it('says so when there is nothing', async () => {
    renderHome('home-3', []);
    expect(await screen.findByText('Du är inte med i någon pågående insats.')).toBeInTheDocument();
  });

  it('offline: uses the incidents already opened on this device', async () => {
    localStorage.setItem(
      'stabsstod:incidentMeta:home-4:i9',
      JSON.stringify({
        incident: inc('i9', 'Sparad insats', 'staff_member'),
        members: [],
        functions: [],
      }),
    );
    localStorage.setItem(
      'stabsstod:incidentMeta:other-user:i8',
      JSON.stringify({
        incident: inc('i8', 'Någon annans', 'staff_member'),
        members: [],
        functions: [],
      }),
    );
    renderHome('home-4', 'offline');
    expect(await screen.findByRole('link', { name: 'Sparad insats' })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Någon annans')).toBeNull());
  });
});
