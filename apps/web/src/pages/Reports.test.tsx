// Reports hub tests — B7.
import { describe, expect, it, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { I18nextProvider } from 'react-i18next';
import type { Actor } from '@stabsstod/shared';
import i18n from '../i18n.ts';
import Reports from './Reports.js';

const actor = (role: Actor['role']): Actor => ({
  userId: 'u1',
  incidentId: 'inc1',
  role,
  functionIds: [],
});

function renderReports(a: Actor | null) {
  return render(
    <I18nextProvider i18n={i18n}>
      <MemoryRouter>
        <Reports incidentId="inc1" actor={a} incidentName="Skogsbrand Norr" />
      </MemoryRouter>
    </I18nextProvider>,
  );
}

describe('Reports hub (B7)', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('shows five cards with correct links for a chief', () => {
    renderReports(actor('chief_of_staff'));
    const hrefOf = (name: RegExp) => screen.getByRole('link', { name }).getAttribute('href');
    expect(hrefOf(/lägesrapport/i)).toBe('/incidents/inc1/sitrep');
    expect(hrefOf(/avvecklingsplan/i)).toBe('/incidents/inc1/closure-plan');
    expect(hrefOf(/utvärdering/i)).toBe('/incidents/inc1/evaluation');
    const wall = screen.getByRole('link', { name: /väggvisning/i });
    expect(wall.getAttribute('href')).toBe('/incidents/inc1/wall');
    expect(wall.getAttribute('target')).toBe('_blank');
    expect(screen.getByRole('button', { name: /arkivexport/i })).toBeTruthy();
  });

  it('export posts to the API and triggers a download', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('zip', { status: 200 }));
    const create = vi.fn(() => 'blob:x');
    const revoke = vi.fn();
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke });
    renderReports(actor('chief_of_staff'));
    fireEvent.click(screen.getByRole('button', { name: /arkivexport/i }));
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/export/archive',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('disables export for an observer', () => {
    renderReports(actor('observer'));
    const btn = screen.getByRole('button', { name: /arkivexport/i }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
  });
});
