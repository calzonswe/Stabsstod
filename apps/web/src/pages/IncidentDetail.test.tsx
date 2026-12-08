// Incident workspace redirect tests — M33 (role-specific landing)
//
// /incidents/:id sends the signed-in user to a role-specific landing page:
//   chief_of_staff / deputy_chief → /incidents/:id/dashboard (M32)
//   every other role              → /incidents/:id/home (M33)
// Once per browser session per incident (sessionStorage flag), so the
// workspace itself stays reachable via the landing page's "Tillbaka" link
// without a redirect loop.

import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import '../testMockDexie.js';
import i18n from '../i18n.ts';
import IncidentWorkspace from './IncidentDetail.tsx';
import { AuthProvider } from '../contexts/AuthContext.js';
import IncidentLayout from '../layout/IncidentLayout.js';
import { act } from '@testing-library/react';
import { INCIDENT_STATUS_EVENT } from '../syncEngine.js';

const INCIDENT_ID = 'inc-redirect';

// The incident role of the signed-in user (the API reports it in the
// incident payload).
let incidentRole = 'staff_member';
let incidentStatus = 'active';

function incidentResponse() {
  return {
    incident: {
      id: INCIDENT_ID,
      name: 'Incident M33',
      type: null,
      startedAt: new Date().toISOString(),
      status: incidentStatus,
      createdBy: 'user-staff',
      createdAt: new Date().toISOString(),
      role: incidentRole,
    },
    functions: [{ id: 'fn-1', name: 'Ledning' }],
    members: [
      {
        id: 'user-staff',
        username: 'staffan',
        displayName: null,
        role: incidentRole,
        functionIds: ['fn-1'],
      },
    ],
  };
}

function jsonResponse(body: unknown) {
  return { ok: true, status: 200, json: async () => body } as unknown as Response;
}

function renderWorkspace() {
  return render(
    <I18nextProvider i18n={i18n}>
      <AuthProvider>
        <MemoryRouter initialEntries={[`/incidents/${INCIDENT_ID}`]}>
          <Routes>
            {/* B2: same nesting as App.tsx — one shared sync context per incident. */}
            <Route path="/incidents/:id" element={<IncidentLayout />}>
              <Route index element={<IncidentWorkspace />} />
              <Route path="dashboard" element={<div>DASHBOARD-LANDING</div>} />
              <Route path="home" element={<div>HOME-LANDING</div>} />
            </Route>
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </I18nextProvider>,
  );
}

describe('Incident workspace role-specific landing (M33)', () => {
  beforeEach(() => {
    incidentRole = 'staff_member';
    incidentStatus = 'active';
    sessionStorage.clear();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL | Request) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url === '/api/auth/me') {
          return jsonResponse({
            user: { id: 'user-staff', username: 'staffan', role: 'user', mustChangePassword: false },
          });
        }
        if (url.startsWith(`/api/incidents/${INCIDENT_ID}`)) {
          return jsonResponse(incidentResponse());
        }
        return jsonResponse({ error: `unexpected ${url}` });
      }),
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('sends a non-chief role to the function home once per session', async () => {
    incidentRole = 'function_lead';
    renderWorkspace();

    expect(await screen.findByText('HOME-LANDING')).toBeInTheDocument();
    expect(sessionStorage.getItem(`home-visited-${INCIDENT_ID}`)).toBe('1');
    expect(screen.queryByText('DASHBOARD-LANDING')).toBeNull();
  });

  it('sends the chief of staff to the dashboard', async () => {
    incidentRole = 'chief_of_staff';
    renderWorkspace();

    expect(await screen.findByText('DASHBOARD-LANDING')).toBeInTheDocument();
    expect(sessionStorage.getItem(`dashboard-visited-${INCIDENT_ID}`)).toBe('1');
    expect(screen.queryByText('HOME-LANDING')).toBeNull();
  });

  it('does not redirect again once the home flag is set (no loop)', async () => {
    incidentRole = 'staff_member';
    sessionStorage.setItem(`home-visited-${INCIDENT_ID}`, '1');
    renderWorkspace();

    // The workspace itself renders (the "Tillbaka" landing target).
    expect(await screen.findByText('Incident M33')).toBeInTheDocument();
    expect(screen.queryByText('HOME-LANDING')).toBeNull();
  });

  it('shows functions and members only on the Stab tab (D4)', async () => {
    incidentRole = 'staff_member';
    sessionStorage.setItem(`home-visited-${INCIDENT_ID}`, '1');
    renderWorkspace();
    await screen.findByText('Incident M33');
    expect(screen.queryByRole('heading', { name: 'Medlemmar' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Funktioner' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Stab' }));
    expect(await screen.findByRole('heading', { name: 'Medlemmar' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Funktioner' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Läge' }));
    expect(screen.queryByRole('heading', { name: 'Medlemmar' })).toBeNull();
  });

  async function openStab() {
    sessionStorage.setItem(`home-visited-${INCIDENT_ID}`, '1');
    sessionStorage.setItem(`dashboard-visited-${INCIDENT_ID}`, '1');
    renderWorkspace();
    await screen.findByText('Incident M33');
    fireEvent.click(screen.getByRole('button', { name: 'Stab' }));
    await screen.findByRole('heading', { name: 'Funktioner' });
  }

  it('offers the function rename field only to chief/deputy of an open incident (D5.c)', async () => {
    incidentRole = 'decision_maker';
    await openStab();
    expect(screen.queryByRole('textbox', { name: 'Funktionsnamn' })).toBeNull();
    cleanup();

    incidentRole = 'chief_of_staff';
    await openStab();
    expect(screen.getByRole('textbox', { name: 'Funktionsnamn' })).toBeInTheDocument();
    cleanup();

    incidentRole = 'chief_of_staff';
    incidentStatus = 'closed';
    await openStab();
    expect(screen.queryByRole('textbox', { name: 'Funktionsnamn' })).toBeNull();
  });

  it('turns read-only at once when the server announces the incident closed (D5 fix round 1)', async () => {
    incidentRole = 'chief_of_staff';
    sessionStorage.setItem(`dashboard-visited-${INCIDENT_ID}`, '1');
    renderWorkspace();
    await screen.findByText('Incident M33');
    fireEvent.click(screen.getByRole('button', { name: 'Logg' }));
    const create = await screen.findByRole('button', { name: 'Ny loggpost' });
    expect(create).toBeEnabled();
    act(() => {
      window.dispatchEvent(
        new CustomEvent(INCIDENT_STATUS_EVENT, { detail: { incidentId: INCIDENT_ID, status: 'closed' } }),
      );
    });
    expect(screen.getByRole('button', { name: 'Ny loggpost' })).toBeDisabled();
  });
});

describe('Incident workspace offline fallback (E1)', () => {
  type Mode = 'ok' | 'network' | 'status';
  let mode: Mode = 'ok';
  let failStatus = 403;

  beforeEach(() => {
    mode = 'ok';
    incidentRole = 'staff_member';
    incidentStatus = 'active';
    sessionStorage.clear();
    localStorage.clear();
    sessionStorage.setItem(`home-visited-${INCIDENT_ID}`, '1');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL | Request) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url === '/api/auth/me') {
          return jsonResponse({
            user: { id: 'user-staff', username: 'staffan', role: 'user', mustChangePassword: false },
          });
        }
        if (url.startsWith(`/api/incidents/${INCIDENT_ID}`)) {
          if (mode === 'network') throw new TypeError('Failed to fetch');
          if (mode === 'status') {
            return { ok: false, status: failStatus, json: async () => ({}) } as unknown as Response;
          }
          return jsonResponse(incidentResponse());
        }
        return jsonResponse({ error: `unexpected ${url}` });
      }),
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  async function primeCacheThenReload(next: Mode) {
    renderWorkspace();
    await screen.findByText('Incident M33');
    cleanup();
    mode = next;
    renderWorkspace();
  }

  it('opens the workspace from the cached copy when the network fails', async () => {
    await primeCacheThenReload('network');
    expect(await screen.findByText('Incident M33')).toBeInTheDocument();
  });

  it.each([502, 503, 504])('treats a proxy %i like a network failure', async (status) => {
    failStatus = status;
    await primeCacheThenReload('status');
    expect(await screen.findByText('Incident M33')).toBeInTheDocument();
  });

  it('shows the error and not the cached copy on 403', async () => {
    failStatus = 403;
    await primeCacheThenReload('status');
    expect(await screen.findByText(/failed: 403/)).toBeInTheDocument();
    expect(screen.queryByText('Incident M33')).toBeNull();
  });
});
