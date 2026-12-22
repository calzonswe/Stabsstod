// B13 — background sync: a record written offline in an incident reaches the
// server after the user has left the incident's screens, without reopening
// the incident.
//
//   1. User opens the incident workspace, goes offline, writes a fact.
//   2. User goes back to the incident list (client-side navigation, so the
//      incident's IncidentSyncProvider unmounts while still offline).
//   3. The network returns: the app-level BackgroundSync pushes the record.
//   4. The server has it (checked with the pull API, no incident screen open).
import { test, expect, type Page } from '@playwright/test';
import { createUsableUser } from '../lib/helpers.js';

const SUFFIX = `${Date.now()}${Math.floor(Math.random() * 10_000)}`;
const USERNAME = `b13-${SUFFIX}`;
const PASSWORD = 'B13-background-pass-1';
const FACT_TEXT = `B13-faktum ${SUFFIX}`;

async function loginAs(page: Page, username: string, password: string): Promise<void> {
  await page.goto('/login');
  await page.locator('input[type="text"]').fill(username);
  await page.locator('input[type="password"]').fill(password);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL((url) => url.pathname === '/');
}

async function openIncidentWorkspace(page: Page, incidentId: string): Promise<void> {
  await page.goto(`/incidents/${incidentId}`);
  const back = page.getByRole('link', { name: 'Till arbetsytan' });
  await expect(back).toBeVisible({ timeout: 15_000 });
  await back.click();
  await page.waitForURL((url) => url.pathname === `/incidents/${incidentId}`);
  await expect(page.getByRole('button', { name: 'Läge' })).toBeVisible({ timeout: 15_000 });
}

test('a record written offline syncs after leaving the incident, without reopening it', async ({
  browser,
  page,
}) => {
  test.setTimeout(120_000);

  await loginAs(page, 'admin', process.env.E2E_ADMIN_PASSWORD ?? '');
  const userId = await createUsableUser(page.request, USERNAME, PASSWORD, 'B13 user');
  const incRes = await page.request.post('/api/incidents', {
    data: {
      name: `B13 background ${SUFFIX}`,
      type: 'Test',
      startedAt: new Date().toISOString(),
      presetId: 'small',
      members: [{ userId, role: 'chief_of_staff' }],
    },
  });
  expect(incRes.ok()).toBeTruthy();
  const incidentId = ((await incRes.json()) as { incident: { id: string } }).incident.id;

  const context = await browser.newContext();
  const userPage = await context.newPage();
  userPage.on('console', (msg) => {
    if (msg.type() === 'error') console.log('[console.error]', msg.text().slice(0, 300));
  });
  await loginAs(userPage, USERNAME, PASSWORD);
  await openIncidentWorkspace(userPage, incidentId);

  // 1. Offline: write a fact.
  await context.setOffline(true);
  await userPage.getByRole('button', { name: 'Ny post' }).click();
  const factForm = userPage
    .locator('form')
    .filter({ has: userPage.getByPlaceholder('Beskriv faktumet eller antagandet') });
  await factForm.getByPlaceholder('Beskriv faktumet eller antagandet').fill(FACT_TEXT);
  await factForm.getByRole('button', { name: 'Spara' }).click();
  // Match the saved entry (a <p>), not the form's textarea: for a moment after
  // "Spara" both hold the text, and getByText alone then fails strict mode.
  await expect(userPage.locator('p', { hasText: FACT_TEXT })).toBeVisible({ timeout: 10_000 });

  // 2. Back to the incident list (client-side: the app header link).
  await userPage.getByRole('link', { name: 'Stabsstöd' }).first().click();
  await userPage.waitForURL((url) => url.pathname === '/');
  // The header shows the unsynced change while offline.
  await expect(userPage.getByText('1 ej synkade')).toBeVisible({ timeout: 10_000 });

  // 3. Network back: BackgroundSync runs on the 'online' event.
  await context.setOffline(false);

  // 4. The server has the record; the incident was never reopened.
  await expect
    .poll(
      async () => {
        const res = await userPage.request.get(
          `/api/sync/pull?incidentId=${incidentId}&since=0&limit=500`,
        );
        if (!res.ok()) return false;
        return JSON.stringify(await res.json()).includes(FACT_TEXT);
      },
      { timeout: 45_000 },
    )
    .toBe(true);
  expect(new URL(userPage.url()).pathname).toBe('/');
  await expect(userPage.getByText(/ej synkade/)).toHaveCount(0, { timeout: 10_000 });

  await context.close();
});
