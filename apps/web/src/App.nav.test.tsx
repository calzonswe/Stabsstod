// Main navigation: reachable for every role and on narrow screens, with the
// current page highlighted after client-side navigation.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import './testMockDexie.js';
import i18n from './i18n.ts';
import App from './App.js';

let role = 'user';

function renderApp() {
  render(
    <I18nextProvider i18n={i18n}>
      <App />
    </I18nextProvider>,
  );
}

describe('main navigation', () => {
  beforeEach(() => {
    role = 'user';
    localStorage.clear();
    window.history.pushState({}, '', '/');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          user: { id: 'u1', username: 'testuser', role, mustChangePassword: false },
          incidents: [],
          presets: [],
          users: [],
        }),
      })),
    );
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('gives a non-admin a link to the incidents, but not to the admin pages', async () => {
    renderApp();
    const nav = await screen.findByRole('navigation', { name: 'Huvudmeny' });
    expect(within(nav).getByRole('link', { name: 'Insatser' })).toHaveAttribute(
      'href',
      '/incidents',
    );
    expect(within(nav).queryByRole('link', { name: 'Användare' })).toBeNull();
    expect(within(nav).queryByRole('link', { name: 'Inställningar' })).toBeNull();
  });

  it('is not hidden on narrow screens', async () => {
    renderApp();
    const nav = await screen.findByRole('navigation', { name: 'Huvudmeny' });
    expect(nav.className.split(' ')).not.toContain('hidden');
  });

  it('moves the highlight to the page the user navigates to', async () => {
    renderApp();
    const nav = await screen.findByRole('navigation', { name: 'Huvudmeny' });
    const home = within(nav).getByRole('link', { name: 'Hem' });
    expect(home).toHaveAttribute('aria-current', 'page');
    fireEvent.click(within(nav).getByRole('link', { name: 'Insatser' }));
    await waitFor(() =>
      expect(within(nav).getByRole('link', { name: 'Insatser' })).toHaveAttribute(
        'aria-current',
        'page',
      ),
    );
    expect(home).not.toHaveAttribute('aria-current');
  });

  it('does not offer "Ny insats" to a non-admin', async () => {
    window.history.pushState({}, '', '/incidents');
    renderApp();
    await screen.findByRole('heading', { name: 'Insatser' });
    expect(screen.queryByRole('link', { name: 'Ny insats' })).toBeNull();
  });

  it('has the dark mode switch in the header', async () => {
    renderApp();
    expect(await screen.findByRole('switch', { name: 'Mörkt läge' })).toBeInTheDocument();
  });

  it('names the two incident links after where they go', async () => {
    window.history.pushState({}, '', '/incidents');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          user: { id: 'u1', username: 'testuser', role, mustChangePassword: false },
          incidents: [
            {
              id: 'i1',
              name: 'A',
              type: null,
              startedAt: null,
              status: 'active',
              createdAt: '',
              role: 'chief_of_staff',
            },
            {
              id: 'i2',
              name: 'B',
              type: null,
              startedAt: null,
              status: 'active',
              createdAt: '',
              role: 'staff_member',
            },
          ],
        }),
      })),
    );
    renderApp();
    expect(await screen.findByRole('link', { name: 'Översikt' })).toHaveAttribute(
      'href',
      '/incidents/i1/dashboard',
    );
    expect(screen.getByRole('link', { name: 'Min funktion' })).toHaveAttribute(
      'href',
      '/incidents/i2/home',
    );
  });

  it('offers "Ny insats" to an admin', async () => {
    role = 'admin';
    window.history.pushState({}, '', '/incidents');
    renderApp();
    expect(await screen.findByRole('link', { name: 'Ny insats' })).toBeInTheDocument();
  });

  it('explains in Swedish when a non-admin opens an admin page', async () => {
    window.history.pushState({}, '', '/incidents/create');
    renderApp();
    expect(await screen.findByRole('heading', { name: 'Ingen behörighet' })).toBeInTheDocument();
    expect(screen.queryByText(/Forbidden|Administrator access/)).toBeNull();
  });
});
