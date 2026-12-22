// Attachments E2E — B12
//
// Upload a small PNG through the real UI (file input → Dexie blob queue →
// uploaded automatically by the sync engine as raw bytes), then, in a SECOND
// browser context (another device: no local copy), click "Ladda ner" and
// compare the downloaded bytes. Binary content must survive the round trip
// unchanged (before B12 every non-UTF-8 byte was corrupted and the upload
// failed with "hash mismatch").

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';

// 1x1 PNG: starts with 0x89 'PNG' — not valid UTF-8.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const PNG_HASH = createHash('sha256').update(PNG).digest('hex');

async function login(page: Page): Promise<void> {
  await page.goto('/login');
  await page.locator('input[type="text"]').fill('admin');
  await page.locator('input[type="password"]').fill(process.env.E2E_ADMIN_PASSWORD ?? '');
  await page.locator('button[type="submit"]').click();
  await page.waitForURL((url) => url.pathname === '/');
}

async function openStaffTab(page: Page, incidentId: string): Promise<void> {
  // The creator (chief_of_staff) lands on the dashboard; step back to the
  // workspace and open the "Stab" tab, where the attachments section lives.
  await page.goto(`/incidents/${incidentId}`);
  const back = page.getByRole('link', { name: 'Till arbetsytan' });
  await expect(back).toBeVisible({ timeout: 15_000 });
  await back.click();
  await page.waitForURL((url) => url.pathname === `/incidents/${incidentId}`);
  await page.getByRole('button', { name: 'Stab', exact: true }).click();
  await page.getByRole('button', { name: 'Bilagor', exact: true }).click();
}

test('a PNG uploaded through the UI downloads byte-identical on another device', async ({
  page,
  browser,
}) => {
  test.setTimeout(90_000);
  await login(page);

  const created = await page.request.post('/api/incidents', {
    data: {
      name: `Bilagetest ${Date.now()}${Math.floor(Math.random() * 10_000)}`,
      type: 'Test',
      startedAt: new Date().toISOString(),
      presetId: 'small',
    },
  });
  expect(created.ok()).toBeTruthy();
  const { incident } = (await created.json()) as { incident: { id: string } };

  await openStaffTab(page, incident.id);

  await page.locator('input[type="file"]').setInputFiles({
    name: 'pixel.png',
    mimeType: 'image/png',
    buffer: PNG,
  });
  await page.getByRole('button', { name: 'Ladda upp', exact: true }).click();
  // No button press: the sync engine uploads the queued bytes on its own.
  await expect(page.getByText('Uppladdad', { exact: true })).toBeVisible({ timeout: 15_000 });

  // The record syncs in the background; once it has, the server serves the
  // file to members of the incident.
  await expect
    .poll(async () => (await page.request.get(`/api/attachments/${PNG_HASH}`)).status(), {
      timeout: 20_000,
    })
    .toBe(200);
  const res = await page.request.get(`/api/attachments/${PNG_HASH}`);
  expect(res.headers()['content-type']).toContain('image/png');
  expect(res.headers()['content-disposition']).toContain("filename*=UTF-8''pixel.png");
  const body = await res.body();
  expect(Buffer.compare(body, PNG)).toBe(0);

  // Second device: a fresh browser context has no local copy, so "Ladda ner"
  // must fetch the bytes from the server.
  const otherCtx = await browser.newContext();
  try {
    const other = await otherCtx.newPage();
    await login(other);
    await openStaffTab(other, incident.id);
    const button = other.getByTestId(`attachment-download-${PNG_HASH}`);
    await expect(button).toBeVisible({ timeout: 15_000 });
    const [download] = await Promise.all([other.waitForEvent('download'), button.click()]);
    expect(download.suggestedFilename()).toBe('pixel.png');
    const path = await download.path();
    expect(Buffer.compare(readFileSync(path), PNG)).toBe(0);
  } finally {
    await otherCtx.close();
  }

  // Path traversal is refused outright.
  const traversal = await page.request.get('/api/attachments/..%2F..%2Fetc%2Fpasswd');
  expect(traversal.status()).toBe(400);
});
