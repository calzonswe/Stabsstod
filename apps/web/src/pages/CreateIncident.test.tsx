import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router-dom';
import '../testMockDexie.js';
import i18n from '../i18n.ts';
import { AuthProvider } from '../contexts/AuthContext.js';
import CreateIncident from './CreateIncident.tsx';

function stubApi(createStatus = 200) {
  const fetchMock = vi.fn(async (...[input]: [RequestInfo | URL, RequestInit?]) => {
    const url = String(input);
    const body =
      url === '/api/auth/me'
        ? { user: { id: 'a1', username: 'admin', role: 'admin', mustChangePassword: false } }
        : url === '/api/presets'
          ? {
              presets: [
                { id: 'small', name: 'Small', functionCount: 2, functions: ['Analys', 'Stöd'] },
                { id: 'medium', name: 'Medium', functionCount: 1, functions: ['Analys'] },
              ],
            }
          : url === '/api/admin/users'
            ? {
                // The shape the API really sends (snake case).
                users: [
                  { id: 'a1', username: 'admin', display_name: null, disabled: false },
                  { id: 'u1', username: 'karin', display_name: 'Karin Berg', disabled: false },
                ],
              }
            : {};
    const status = url === '/api/incidents' ? createStatus : 200;
    return { ok: status < 400, status, json: async () => body } as unknown as Response;
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function renderPage() {
  return render(
    <I18nextProvider i18n={i18n}>
      <AuthProvider>
        <MemoryRouter>
          <CreateIncident />
        </MemoryRouter>
      </AuthProvider>
    </I18nextProvider>,
  );
}

describe('CreateIncident members', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('adds a member without submitting the incident, then creates it with that member', async () => {
    const fetchMock = stubApi();
    const posts = () =>
      fetchMock.mock.calls.filter(
        ([url, init]) => url === '/api/incidents' && init?.method === 'POST',
      );
    const { container } = renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Lägg till' }));
    // A form inside a form is invalid HTML: in a browser its submit reloads
    // the page and everything typed is lost.
    expect(container.querySelector('form form')).toBeNull();

    await screen.findByRole('option', { name: 'Karin Berg (karin)' });
    // Nobody is picked in advance.
    expect(screen.getByLabelText('Användare')).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Spara' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Användare'), { target: { value: 'u1' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Analys' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Stöd' }));
    fireEvent.click(screen.getByRole('button', { name: 'Spara' }));
    expect(await screen.findByText(/Karin Berg —/)).toBeInTheDocument();
    expect(posts()).toHaveLength(0);

    fireEvent.change(container.querySelector('input[required]')!, { target: { value: 'Övning' } });
    fireEvent.click(screen.getByRole('button', { name: i18n.t('incidents.form.create') }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(JSON.parse(String(posts()[0]![1]!.body)).members).toEqual([
      { userId: 'u1', role: 'staff_member', functionNames: ['Analys', 'Stöd'] },
    ]);
  });

  it('cannot start an incident as closed', async () => {
    stubApi();
    renderPage();
    await screen.findByRole('button', { name: 'Lägg till' });
    expect(screen.getByRole('option', { name: 'Aktiv' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Avslutad' })).toBeNull();
  });

  it('keeps what was typed when creating fails', async () => {
    stubApi(500);
    const { container } = renderPage();
    await screen.findByRole('button', { name: 'Lägg till' });
    fireEvent.change(container.querySelector('input[required]')!, { target: { value: 'Övning' } });
    fireEvent.click(screen.getByRole('button', { name: i18n.t('incidents.form.create') }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Det gick inte att skapa insatsen');
    expect(container.querySelector('input[required]')).toHaveValue('Övning');
  });
});
