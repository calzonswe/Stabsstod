import { render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import i18n from '../i18n.ts';
import { AuthProvider, useAuth } from '../contexts/AuthContext.js';
import { ReloginDialog } from './ReloginDialog.js';

const USER = { id: 'u1', username: 'admin', role: 'admin' as const, mustChangePassword: false };

function Shell() {
  const { sessionExpired, markSessionExpired, user } = useAuth();
  return (
    <div>
      <span data-testid="expired">{String(sessionExpired)}</span>
      <button onClick={markSessionExpired}>expire</button>
      {user && sessionExpired && <ReloginDialog />}
    </div>
  );
}

function setup(loginOk: boolean) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/api/auth/login')) {
      return loginOk
        ? { ok: true, status: 200, json: async () => ({ user: USER }) }
        : { ok: false, status: 401, json: async () => ({}) };
    }
    return { ok: true, status: 200, json: async () => ({ user: USER }) };
  });
  vi.stubGlobal('fetch', fetchMock);
  render(
    <I18nextProvider i18n={i18n}>
      <AuthProvider>
        <Shell />
      </AuthProvider>
    </I18nextProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('ReloginDialog', () => {
  it('shows the read-only username and clears sessionExpired after login', async () => {
    setup(true);
    fireEvent.click(await screen.findByText('expire'));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(screen.getByLabelText(i18n.t('auth.login.username'))).toHaveValue('admin');
    expect(screen.getByLabelText(i18n.t('auth.login.username'))).toHaveAttribute('readonly');
    fireEvent.change(screen.getByLabelText(i18n.t('auth.login.password')), {
      target: { value: 'pw' },
    });
    fireEvent.click(screen.getByRole('button', { name: i18n.t('auth.login.signIn') }));
    await waitFor(() => expect(screen.getByTestId('expired')).toHaveTextContent('false'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('stays open and shows an error on a wrong password', async () => {
    setup(false);
    fireEvent.click(await screen.findByText('expire'));
    fireEvent.change(await screen.findByLabelText(i18n.t('auth.login.password')), {
      target: { value: 'bad' },
    });
    fireEvent.click(screen.getByRole('button', { name: i18n.t('auth.login.signIn') }));
    expect(await screen.findByRole('alert')).toHaveTextContent(i18n.t('auth.login.failed'));
    expect(screen.getByTestId('expired')).toHaveTextContent('true');
  });
});
