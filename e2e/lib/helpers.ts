// Shared helpers for the offline / resilience e2e tests (isolated stack,
// compose project stabsstod-e2e, http://localhost:3101).

import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, request as pwRequest, type APIRequestContext, type BrowserContext, type Page } from '@playwright/test';

const here = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(here, '..', '..');

export const PASSWORD = 'E1-resilience-pass-1';

/**
 * Admin creates a user who can log in straight away with `password`.
 * Admin-created accounts must change their password at first login (final
 * review I6), so the user is created with a throwaway initial password and
 * then changes it to `password` through the real change-password API.
 * `admin` must be a request context signed in as an admin.
 */
export async function createUsableUser(
  admin: APIRequestContext,
  username: string,
  password: string,
  displayName: string = username,
): Promise<string> {
  const initial = `${password}-initial-0`;
  const res = await admin.post('/api/admin/users', {
    data: { username, password: initial, displayName },
  });
  expect(res.status()).toBe(201);
  const id = ((await res.json()) as { user: { id: string } }).user.id;
  const own = await pwRequest.newContext({ baseURL: 'http://localhost:3101' });
  try {
    const login = await own.post('/api/auth/login', { data: { username, password: initial } });
    expect(login.status()).toBe(200);
    const change = await own.post('/api/auth/change-password', {
      data: { currentPassword: initial, newPassword: password },
    });
    expect(change.status()).toBe(200);
    await own.post('/api/auth/logout');
  } finally {
    await own.dispose();
  }
  return id;
}

export async function loginAs(page: Page, username: string, password: string): Promise<void> {
  await page.goto('/login');
  await page.locator('input[type="text"]').fill(username);
  await page.locator('input[type="password"]').fill(password);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL((url) => url.pathname === '/');
}

/** Open the incident workspace (chiefs see the dashboard once per session). */
export async function openIncidentWorkspace(page: Page, incidentId: string): Promise<void> {
  await page.goto(`/incidents/${incidentId}`);
  const back = page.getByRole('link', { name: 'Till arbetsytan' });
  await expect(back).toBeVisible({ timeout: 15_000 });
  await back.click();
  await page.waitForURL((url) => url.pathname === `/incidents/${incidentId}`);
  await expect(page.getByRole('button', { name: 'Läge' })).toBeVisible({ timeout: 15_000 });
}

export interface Fixture {
  incidentId: string;
  userA: string;
  userB: string;
}

/** Admin (on `adminPage`) creates two users and an incident both chiefs of. */
export async function createFixture(
  adminPage: Page,
  usernameA: string,
  usernameB: string,
  incidentName: string,
): Promise<Fixture> {
  await loginAs(adminPage, 'admin', process.env.E2E_ADMIN_PASSWORD ?? '');
  const mk = (username: string): Promise<string> =>
    createUsableUser(adminPage.request, username, PASSWORD);
  const userA = await mk(usernameA);
  const userB = await mk(usernameB);
  const res = await adminPage.request.post('/api/incidents', {
    data: {
      name: incidentName,
      type: 'Test',
      startedAt: new Date().toISOString(),
      presetId: 'small',
      members: [
        { userId: userA, role: 'chief_of_staff' },
        { userId: userB, role: 'chief_of_staff' },
      ],
    },
  });
  expect(res.ok()).toBeTruthy();
  const incidentId = ((await res.json()) as { incident: { id: string } }).incident.id;
  return { incidentId, userA, userB };
}

/** Create one log entry through the UI (Logg tab must be open). */
export async function writeLogEntry(page: Page, text: string): Promise<void> {
  const field = page.getByPlaceholder('Vad har hänt?');
  await page.getByRole('button', { name: 'Ny loggpost' }).click();
  const form = page.locator('form').filter({ has: field });
  await field.fill(text);
  await form.getByRole('button', { name: 'Spara' }).click();
  // The form closes once the entry is saved locally.
  await expect(field).toBeHidden({ timeout: 10_000 });
  await expect(page.getByText(text).first()).toBeVisible({ timeout: 10_000 });
}

export interface PulledRecord {
  id: string;
  entityId: string;
  entityType: string;
  payload: Record<string, unknown>;
}

/** All records of an incident from the server, via the sync API. */
export async function pullAll(page: Page, incidentId: string): Promise<PulledRecord[]> {
  const res = await page.request.get(
    `/api/sync/pull?incidentId=${incidentId}&since=0&limit=500`,
  );
  expect(res.ok()).toBeTruthy();
  return ((await res.json()) as { records: PulledRecord[] }).records;
}

/** Number of entries still in the browser's local outbox for this user. */
export async function outboxCount(page: Page, userId: string): Promise<number> {
  return page.evaluate(
    (dbName) =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open(dbName);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const req = db.transaction('outbox').objectStore('outbox').count();
          req.onerror = () => reject(req.error);
          req.onsuccess = () => {
            db.close();
            resolve(req.result);
          };
        };
      }),
    `stabsstod-${userId}`,
  );
}

// ---------------------------------------------------------------------------
// docker compose control of the isolated stack
// ---------------------------------------------------------------------------

const COMPOSE = [
  'compose', '-p', 'stabsstod-e2e', '-f', 'docker-compose.e2e.yml',
  '--env-file', 'e2e/.env.e2e',
];

export function compose(...args: string[]): string {
  return execFileSync('docker', [...COMPOSE, ...args], { cwd: REPO_ROOT, encoding: 'utf8' });
}

/** Container health ("healthy" | "unhealthy" | "starting" | "none" | "down"). */
export function serviceHealth(service: string): string {
  const id = compose('ps', '-q', service).trim();
  if (!id) return 'down';
  try {
    return execFileSync(
      'docker',
      ['inspect', '-f', '{{if .State.Running}}{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}{{else}}down{{end}}', id],
      { encoding: 'utf8' },
    ).trim();
  } catch {
    return 'down';
  }
}

/** SIGKILL a service (like a power cut); `restart: unless-stopped` revives it. */
export function killService(service: string): void {
  compose('kill', service);
}

export function ensureStarted(service: string): void {
  // `start` on an already-running (auto-restarted) container is a no-op.
  compose('start', service);
}

export async function waitHealthy(service: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let last = '';
  while (Date.now() < deadline) {
    last = serviceHealth(service);
    if (last === 'healthy') return;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`${service} not healthy within ${timeoutMs} ms (last state: ${last})`);
}

export async function closeAll(...contexts: BrowserContext[]): Promise<void> {
  for (const c of contexts) await c.close();
}

/** When the service's container last started (changes after a kill + restart). */
export function startedAt(service: string): string {
  const id = compose('ps', '-q', service).trim();
  return execFileSync('docker', ['inspect', '-f', '{{.State.StartedAt}}', id], {
    encoding: 'utf8',
  }).trim();
}
