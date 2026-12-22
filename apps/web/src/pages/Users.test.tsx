import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import '../testMockDexie.js';
import i18n from '../i18n.ts';
import { AuthProvider } from '../contexts/AuthContext.js';
import Users from './Users.tsx';

const row = (id: string, username: string, role: string, disabled = false) => ({
  id,
  username,
  display_name: null,
  role,
  disabled,
  preferred_language: 'sv',
  must_change_password: false,
  created_at: '2026-01-01T00:00:00Z',
});

function renderUsers() {
  const fetchMock = vi.fn(async (...[input]: [RequestInfo | URL, RequestInit?]) => {
    const body =
      String(input) === '/api/auth/me'
        ? { user: { id: 'a1', username: 'admin', role: 'admin', mustChangePassword: false } }
        : {
            users: [
              row('a1', 'admin', 'admin'),
              row('u1', 'per', 'user'),
              row('u2', 'old', 'user', true),
            ],
          };
    return { ok: true, status: 200, json: async () => body } as unknown as Response;
  });
  vi.stubGlobal('fetch', fetchMock);
  render(
    <I18nextProvider i18n={i18n}>
      <AuthProvider>
        <Users />
      </AuthProvider>
    </I18nextProvider>,
  );
  return () => fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/disable'));
}

const rowOf = async (name: string) => (await screen.findByText(name)).closest('tr')!;

describe('Users: deactivating accounts', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('does not let an admin deactivate their own account', async () => {
    renderUsers();
    const own = await rowOf('admin');
    await waitFor(() =>
      expect(within(own).getByRole('button', { name: 'Inaktivera' })).toBeDisabled(),
    );
  });

  it('asks before deactivating, and does nothing on cancel', async () => {
    const calls = renderUsers();
    fireEvent.click(within(await rowOf('per')).getByRole('button', { name: 'Inaktivera' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('per');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Avbryt' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls()).toHaveLength(0);
  });

  it('deactivates after confirmation', async () => {
    const calls = renderUsers();
    fireEvent.click(within(await rowOf('per')).getByRole('button', { name: 'Inaktivera' }));
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Inaktivera' }),
    );
    await waitFor(() => expect(calls()).toHaveLength(1));
    expect(calls()[0]![0]).toBe('/api/admin/users/u1/disable');
    expect(JSON.parse(String(calls()[0]![1]!.body))).toEqual({ disabled: true });
  });

  it('shows the state as text, apart from the action', async () => {
    renderUsers();
    const per = await rowOf('per');
    expect(within(per).getByText('Aktiv')).toBeInTheDocument();
    expect(within(await rowOf('old')).getByText('Inaktiverad')).toBeInTheDocument();
  });

  it('lets an admin change name and role', async () => {
    renderUsers();
    fireEvent.click(within(await rowOf('per')).getByRole('button', { name: 'Ändra' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Visningsnamn'), {
      target: { value: 'Per Holm' },
    });
    fireEvent.change(within(dialog).getByLabelText('Roll'), { target: { value: 'admin' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Spara' }));
    const patches = () =>
      vi
        .mocked(fetch)
        .mock.calls.filter(
          ([url, init]) => String(url) === '/api/admin/users/u1' && init?.method === 'PATCH',
        );
    await waitFor(() => expect(patches()).toHaveLength(1));
    expect(JSON.parse(String(patches()[0]![1]!.body))).toEqual({
      displayName: 'Per Holm',
      role: 'admin',
    });
  });

  it('does not offer an admin to take away their own admin role', async () => {
    renderUsers();
    const own = await rowOf('admin');
    await waitFor(() =>
      expect(within(own).getByRole('button', { name: 'Inaktivera' })).toBeDisabled(),
    );
    fireEvent.click(within(own).getByRole('button', { name: 'Ändra' }));
    expect(within(await screen.findByRole('dialog')).getByLabelText('Roll')).toBeDisabled();
  });

  it('reactivates without asking', async () => {
    const calls = renderUsers();
    fireEvent.click(within(await rowOf('old')).getByRole('button', { name: 'Aktivera' }));
    await waitFor(() => expect(calls()).toHaveLength(1));
  });
});
