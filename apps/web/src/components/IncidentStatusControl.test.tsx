// IncidentStatusControl tests — D5 (M36 wind-down through the UI)

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import i18n from '../i18n.ts';
import { IncidentStatusControl } from './IncidentStatusControl.js';

function renderControl(props: Partial<Parameters<typeof IncidentStatusControl>[0]> = {}) {
  const onChanged = vi.fn();
  render(
    <I18nextProvider i18n={i18n}>
      <IncidentStatusControl
        incidentId="inc-1"
        status="active"
        canChange
        isAdmin={false}
        onChanged={onChanged}
        {...props}
      />
    </I18nextProvider>,
  );
  return onChanged;
}

describe('IncidentStatusControl (D5)', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('closing asks for confirmation, then PATCHes the status', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) }) as Response);
    vi.stubGlobal('fetch', fetchMock);
    const onChanged = renderControl();
    fireEvent.click(screen.getByRole('button', { name: 'Stäng insatsen' }));
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Stäng insatsen' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/incidents/inc-1/status',
      expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ status: 'closed' }) }),
    );
  });

  it('starts the wind-down from active', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) }) as Response);
    vi.stubGlobal('fetch', fetchMock);
    renderControl();
    fireEvent.click(screen.getByRole('button', { name: 'Påbörja avveckling' }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/incidents/inc-1/status',
        expect.objectContaining({ body: JSON.stringify({ status: 'winding_down' }) }),
      ),
    );
  });

  it('shows the status only (no buttons) for other roles; a closed incident only offers reopen to an admin', () => {
    renderControl({ canChange: false });
    expect(screen.getByTestId('incident-status')).toHaveTextContent('Aktiv');
    expect(screen.queryByRole('button')).toBeNull();
    cleanup();
    renderControl({ status: 'closed' });
    expect(screen.queryByRole('button')).toBeNull();
    cleanup();
    renderControl({ status: 'closed', isAdmin: true });
    expect(screen.getByRole('button', { name: 'Öppna igen' })).toBeInTheDocument();
  });

  it('a failed request shows an error and does not report a change', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 403 }) as Response));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const onChanged = renderControl();
    fireEvent.click(screen.getByRole('button', { name: 'Påbörja avveckling' }));
    expect(await screen.findByText('Kunde inte ändra status. Försök igen.')).toBeInTheDocument();
    expect(onChanged).not.toHaveBeenCalled();
  });

  it('warns about unsynced changes on this device and offers "Synka först" before closing (F4a)', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) }) as Response);
    vi.stubGlobal('fetch', fetchMock);
    let pending = 2;
    const syncNow = vi.fn(async () => {
      pending = 0;
    });
    renderControl({ pendingChanges: async () => pending, onSyncNow: syncNow });
    fireEvent.click(screen.getByRole('button', { name: 'Stäng insatsen' }));
    const dialog = screen.getByRole('dialog');
    expect(await within(dialog).findByText(/2 ändringar har inte synkats än/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Stäng insatsen' })).toBeDisabled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Synka först' }));
    await waitFor(() => expect(syncNow).toHaveBeenCalled());
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: 'Stäng insatsen' })).toBeEnabled(),
    );
    expect(within(dialog).queryByText(/har inte synkats än/)).toBeNull();
  });
});
