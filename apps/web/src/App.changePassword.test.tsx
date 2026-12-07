import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { I18nextProvider } from 'react-i18next';
import i18n from './i18n.ts';
import App from './App.js';

function stubMe(mustChangePassword: boolean) {
  vi.stubGlobal('fetch', async () => ({
    ok: true,
    json: async () => ({
      user: { id: 'u1', username: 'newbie', role: 'user', mustChangePassword },
    }),
  }));
}

describe('forced password change', () => {
  beforeEach(() => {
    localStorage.clear();
    window.history.pushState({}, '', '/');
  });

  it('shows the change-password form to a user who must change password', async () => {
    stubMe(true);
    render(<I18nextProvider i18n={i18n}><App /></I18nextProvider>);
    expect(await screen.findByRole('heading', { name: 'Byt lösenord' })).toBeInTheDocument();
    expect(window.location.pathname).toBe('/change-password');
  });

  it('lets a normal user open the change-password page voluntarily', async () => {
    stubMe(false);
    window.history.pushState({}, '', '/change-password');
    render(<I18nextProvider i18n={i18n}><App /></I18nextProvider>);
    expect(await screen.findByRole('heading', { name: 'Byt lösenord' })).toBeInTheDocument();
  });
});
