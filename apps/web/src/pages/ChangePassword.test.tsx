// Changing the password: says why a password was refused, and catches a typo
// before anything is sent.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router-dom';
import i18n from '../i18n.ts';
import { AuthProvider } from '../contexts/AuthContext.js';
import ChangePassword from './ChangePassword.tsx';

function setup(answer: { status: number; body: unknown }, mustChangePassword = false) {
  const fetchMock = vi.fn(async (url: string) =>
    url === '/api/auth/me'
      ? {
          ok: true,
          status: 200,
          json: async () => ({
            user: { id: 'u', username: 'per', role: 'user', mustChangePassword },
          }),
        }
      : { ok: answer.status < 400, status: answer.status, json: async () => answer.body },
  );
  vi.stubGlobal('fetch', fetchMock);
  render(
    <I18nextProvider i18n={i18n}>
      <AuthProvider>
        <MemoryRouter>
          <ChangePassword />
        </MemoryRouter>
      </AuthProvider>
    </I18nextProvider>,
  );
  return () => fetchMock.mock.calls.filter(([u]) => u === '/api/auth/change-password').length;
}
function submit(next: string, repeat = next) {
  fireEvent.change(screen.getByLabelText('Nuvarande lösenord'), { target: { value: 'old' } });
  fireEvent.change(screen.getByLabelText('Nytt lösenord'), { target: { value: next } });
  fireEvent.change(screen.getByLabelText('Upprepa nytt lösenord'), { target: { value: repeat } });
  fireEvent.click(screen.getByRole('button', { name: 'Byt lösenord' }));
}

describe('ChangePassword', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('names every rule the new password breaks', async () => {
    setup({
      status: 400,
      body: { error: 'password_policy', details: ['too_short', 'missing_digit'] },
    });
    submit('abc');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('minst 12 tecken');
    expect(alert).toHaveTextContent('minst en siffra');
  });

  it('says that the current password is wrong', async () => {
    setup({ status: 401, body: { error: 'current password incorrect' } });
    submit('ettlangtlosen1');
    expect(await screen.findByRole('alert')).toHaveTextContent('Nuvarande lösenord stämmer inte.');
  });

  it('sends nothing when the two new passwords differ', async () => {
    const sent = setup({ status: 200, body: { ok: true } });
    submit('ettlangtlosen1', 'ettlangtlosen2');
    expect(await screen.findByRole('alert')).toHaveTextContent('De nya lösenorden är inte lika.');
    expect(sent()).toBe(0);
  });

  it('can be cancelled when it is voluntary, not when it is forced', async () => {
    setup({ status: 200, body: {} });
    expect(await screen.findByRole('link', { name: 'Avbryt' })).toHaveAttribute('href', '/account');
    cleanup();
    setup({ status: 200, body: {} }, true);
    await waitFor(() => expect(screen.getByText('För per')).toBeInTheDocument());
    expect(screen.queryByRole('link', { name: 'Avbryt' })).toBeNull();
  });
});
