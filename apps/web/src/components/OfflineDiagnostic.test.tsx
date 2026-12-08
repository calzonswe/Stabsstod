// OfflineDiagnostic tests — C1

import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, cleanup, waitFor, act } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import i18n from '../i18n.ts';
import { OfflineDiagnostic } from './OfflineDiagnostic.js';
import { setSwRegistrationError } from '../swStatus.js';

function renderIt() {
  return render(
    <I18nextProvider i18n={i18n}>
      <OfflineDiagnostic />
    </I18nextProvider>,
  );
}

function stubSecure(value: boolean) {
  vi.stubGlobal('isSecureContext', value);
}

function stubServiceWorker(sw: unknown) {
  Object.defineProperty(navigator, 'serviceWorker', { value: sw, configurable: true });
}

describe('OfflineDiagnostic', () => {
  afterEach(() => {
    cleanup();
    setSwRegistrationError(null);
    vi.unstubAllGlobals();
    // Remove the stub so the next test starts clean.
    delete (navigator as unknown as Record<string, unknown>).serviceWorker;
  });

  it('says offline support is active when a service worker is running', async () => {
    stubSecure(true);
    stubServiceWorker({
      getRegistration: () => Promise.resolve({ active: { state: 'activated' } }),
    });
    renderIt();
    await waitFor(() => expect(screen.getByText(/Offline-stöd: aktivt/)).toBeInTheDocument());
  });

  it('explains that the page is not HTTPS', async () => {
    stubSecure(false);
    stubServiceWorker({ getRegistration: () => Promise.resolve(undefined) });
    renderIt();
    expect(await screen.findByText(/Offline-stöd: inte tillgängligt/)).toBeInTheDocument();
    expect(screen.getByText(/Sidan är inte HTTPS/)).toBeInTheDocument();
  });

  it('explains that the browser has no service worker support', async () => {
    stubSecure(true);
    // navigator.serviceWorker is absent.
    renderIt();
    expect(await screen.findByText(/Offline-stöd: inte tillgängligt/)).toBeInTheDocument();
    expect(screen.getByText(/Webbläsaren stöder inte offline/)).toBeInTheDocument();
  });

  it('shows the error message when the registration lookup fails', async () => {
    stubSecure(true);
    stubServiceWorker({ getRegistration: () => Promise.reject(new Error('boom-registration')) });
    renderIt();
    expect(await screen.findByText(/Offline-stöd: inte tillgängligt/)).toBeInTheDocument();
    expect(screen.getByText(/boom-registration/)).toBeInTheDocument();
  });

  it('says it is not registered yet when there is no registration', async () => {
    stubSecure(true);
    stubServiceWorker({ getRegistration: () => Promise.resolve(undefined) });
    renderIt();
    expect(await screen.findByText(/Offline-stöd: inte tillgängligt/)).toBeInTheDocument();
    expect(screen.getByText(/ännu inte installerad/)).toBeInTheDocument();
  });

  it('shows the registration error captured at start-up', async () => {
    stubSecure(true);
    stubServiceWorker({ getRegistration: () => Promise.resolve(undefined) });
    setSwRegistrationError('SSL certificate error');
    renderIt();
    expect(await screen.findByText(/Offline-stöd: inte tillgängligt/)).toBeInTheDocument();
    expect(screen.getByText(/SSL certificate error/)).toBeInTheDocument();
  });

  it('updates when the registration error arrives after the first look', async () => {
    stubSecure(true);
    stubServiceWorker({ getRegistration: () => Promise.resolve(undefined) });
    renderIt();
    expect(await screen.findByText(/ännu inte installerad/)).toBeInTheDocument();
    act(() => setSwRegistrationError('late-failure'));
    expect(await screen.findByText(/late-failure/)).toBeInTheDocument();
  });
});
