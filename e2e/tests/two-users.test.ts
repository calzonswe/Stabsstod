// Two-user live sync (Definition of Done #3): a chief (admin, who creates the
// incident) and a staff member (e2e-staff2, added to "Genomförande" through the
// member editor) work in separate browser contexts. Writes by one user must
// appear on the other user's screen within 5 s, with no reload, focus change
// or click. Finally the chief's wall display must show a new task.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, type Page } from '@playwright/test';

const here = dirname(fileURLToPath(import.meta.url));
const SUFFIX = `${Date.now()}${Math.floor(Math.random() * 10_000)}`;
const LOG_FROM_STAFF = `Live-logg från stab ${SUFFIX}`;
const LOG_FROM_CHIEF = `Live-logg från chef ${SUFFIX}`;
const TASK_TITLE = `Live-uppgift ${SUFFIX}`;
const LIVE = { timeout: 5000 };

async function login(page: Page, username: string, password: string): Promise<void> {
  await page.goto('/login');
  await page.locator('input[type="text"]').fill(username);
  await page.locator('input[type="password"]').fill(password);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL((url) => url.pathname === '/');
}

/**
 * Open the incident workspace. Entering an incident first lands on the
 * landing page for the user's role (dashboard / function home); its back link
 * leads on to the workspace.
 */
async function openWorkspace(page: Page, incidentId: string): Promise<void> {
  await page.goto(`/incidents/${incidentId}`);
  const back = page.getByRole('link', { name: 'Till arbetsytan' });
  await expect(back).toBeVisible({ timeout: 15_000 });
  await back.click();
  await page.waitForURL((url) => url.pathname === `/incidents/${incidentId}`);
  await expect(page.getByRole('button', { name: 'Läge' })).toBeVisible({ timeout: 15_000 });
}

async function writeLog(page: Page, text: string): Promise<void> {
  await page.getByRole('button', { name: 'Ny loggpost' }).click();
  const form = page.locator('form').filter({ has: page.getByPlaceholder('Vad har hänt?') });
  await form.getByPlaceholder('Vad har hänt?').fill(text);
  await form.getByRole('button', { name: 'Spara' }).click();
  await expect(page.getByText(text).first()).toBeVisible({ timeout: 10_000 });
}

test('two users see each other\'s writes live, and the wall shows a new task', async ({ browser }) => {
  test.setTimeout(120_000);
  const creds = JSON.parse(readFileSync(join(here, '..', '.auth', 'credentials.json'), 'utf8')) as {
    staff2Username: string;
    staff2Password: string;
  };

  // --- Chief (admin; the creator of an incident becomes chief_of_staff) -----
  const chiefCtx = await browser.newContext();
  const chief = await chiefCtx.newPage();
  await login(chief, 'admin', process.env.E2E_ADMIN_PASSWORD ?? '');

  const created = await chief.request.post('/api/incidents', {
    data: {
      name: `Live sync ${SUFFIX}`,
      type: 'Test',
      startedAt: new Date().toISOString(),
      presetId: 'small',
    },
  });
  expect(created.ok()).toBeTruthy();
  const incidentId = ((await created.json()) as { incident: { id: string } }).incident.id;

  // Wall rotation is global; make it fast so the task section shows within 5 s.
  const settings = await chief.request.put('/api/settings', { data: { wallRotateEverySeconds: 1 } });
  expect(settings.ok()).toBeTruthy();

  try {
    // Add e2e-staff2 to "Genomförande" through the member editor (B5).
    await openWorkspace(chief, incidentId);
    // The members block has its own part of the Stab tab.
    await chief.getByRole('button', { name: 'Stab', exact: true }).click();
    await chief.getByRole('button', { name: 'Funktioner och medlemmar', exact: true }).click();
    await chief.getByRole('button', { name: 'Lägg till medlem' }).click();
    await chief.locator('#member-user').selectOption({ label: 'E2E Staff2 (e2e-staff2)' });
    await chief.getByRole('checkbox', { name: 'Genomförande' }).check();
    await chief.getByRole('button', { name: 'Spara', exact: true }).click();
    await expect(chief.getByRole('cell', { name: 'e2e-staff2' })).toBeVisible({ timeout: 10_000 });

    // --- Staff in a separate browser context -------------------------------
    const staffCtx = await browser.newContext();
    const staff = await staffCtx.newPage();
    await login(staff, creds.staff2Username, creds.staff2Password);
    await openWorkspace(staff, incidentId);

    // Both sit on the Logg tab and stay there.
    await chief.getByRole('button', { name: 'Logg', exact: true }).click();
    await staff.getByRole('button', { name: 'Logg', exact: true }).click();
    await expect(chief.getByRole('button', { name: 'Ny loggpost' })).toBeVisible();
    await expect(staff.getByRole('button', { name: 'Ny loggpost' })).toBeVisible();

    // Staff -> chief, no reload / focus / click on the chief's side.
    await writeLog(staff, LOG_FROM_STAFF);
    await expect(chief.getByText(LOG_FROM_STAFF)).toBeVisible(LIVE);

    // Chief -> staff.
    await writeLog(chief, LOG_FROM_CHIEF);
    await expect(staff.getByText(LOG_FROM_CHIEF)).toBeVisible(LIVE);

    // Wall display on its own page in the chief's context.
    const wall = await chiefCtx.newPage();
    await wall.goto(`/incidents/${incidentId}/wall`);
    await expect(wall.getByText(`Insats: Live sync ${SUFFIX}`)).toBeVisible({ timeout: 15_000 });

    // Staff creates a task; the chief's wall shows it within 5 s.
    await staff.getByRole('button', { name: 'Samordning' }).click();
    await staff.getByRole('button', { name: 'Ny uppgift' }).click();
    await staff.getByPlaceholder('Vad ska göras?').fill(TASK_TITLE);
    await staff.getByRole('button', { name: 'Spara' }).click();
    await expect(staff.getByText(TASK_TITLE).first()).toBeVisible({ timeout: 10_000 });
    await expect(wall.getByText(TASK_TITLE)).toBeVisible(LIVE);
  } finally {
    await chief.request.put('/api/settings', { data: { wallRotateEverySeconds: 30 } });
  }
});
