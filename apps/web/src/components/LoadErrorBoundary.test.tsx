import { describe, expect, it, vi, afterEach } from 'vitest';
import { lazy, Suspense } from 'react';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import i18n from '../i18n.ts';
import { LoadErrorBoundary } from './LoadErrorBoundary.js';

const Broken = lazy(() => Promise.reject(new Error('chunk 404')));

describe('LoadErrorBoundary', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('shows the translated message and reload button; the rest stays rendered', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await i18n.changeLanguage('sv');
    render(
      <I18nextProvider i18n={i18n}>
        <p>resten av arbetsytan</p>
        <LoadErrorBoundary>
          <Suspense fallback={<span>laddar</span>}>
            <Broken />
          </Suspense>
        </LoadErrorBoundary>
      </I18nextProvider>,
    );
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Den här delen kunde inte laddas. Ladda om sidan.',
    );
    expect(screen.getByRole('button', { name: 'Ladda om' })).toBeInTheDocument();
    expect(screen.getByText('resten av arbetsytan')).toBeInTheDocument();
  });

  it('the reload button reloads the page', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
    render(
      <I18nextProvider i18n={i18n}>
        <LoadErrorBoundary>
          <Suspense fallback={null}>
            <Broken />
          </Suspense>
        </LoadErrorBoundary>
      </I18nextProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: /Ladda om/ }));
    expect(reload).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
