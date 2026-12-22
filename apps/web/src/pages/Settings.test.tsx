import { describe, expect, it, afterEach, vi } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import '../testMockDexie.js';
import i18n from '../i18n.ts';
import Settings from './Settings.tsx';
import { getDisplayTimeZone, setDisplayTimeZone } from '../time.js';

describe('Settings display time zone', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    setDisplayTimeZone('Europe/Stockholm');
  });

  it('pushes the loaded/saved time zone to the app-wide display zone', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          timezone: 'America/New_York',
          map: { onlineTileUrl: null },
          maxUploadMB: 10,
          wallRotateEverySeconds: 30,
        }),
      })),
    );
    render(
      <I18nextProvider i18n={i18n}>
        <Settings />
      </I18nextProvider>,
    );
    await waitFor(() => expect(getDisplayTimeZone()).toBe('America/New_York'));
    expect(screen.queryByText(/failed/i)).toBeNull();
    expect(document.body.textContent).not.toContain('map.onlineTileUrl');
  });
});
