// Attachments E2E — B12
//
// Upload a small PNG through the real UI (file input → Dexie blob queue →
// POST /api/attachments with the raw bytes), let the attachment record sync,
// then download it from the server and compare the bytes. Binary content
// must survive the round trip unchanged (before B12 every non-UTF-8 byte was
// corrupted and the upload failed with "hash mismatch").

import { createHash } from 'node:crypto';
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

test('a PNG uploaded through the UI downloads byte-identical', async ({ page }) => {
  test.setTimeout(90_000);
  await login(page);

  const created = await page.request.post('/api/incidents', {
    data: {
      name: `Bilagetest ${Date.now()}`,
      type: 'Test',
      startedAt: new Date().toISOString(),
      presetId: 'small',
    },
  });
  expect(created.ok()).toBeTruthy();
  const { incident } = (await created.json()) as { incident: { id: string } };

  // The creator (chief_of_staff) lands on the dashboard; step back to the
  // workspace and open the "Stab" tab, where the attachments section lives.
  await page.goto(`/incidents/${incident.id}`);
  const back = page.getByRole('link', { name: 'Tillbaka' });
  await expect(back).toBeVisible({ timeout: 15_000 });
  await back.click();
  await page.waitForURL((url) => url.pathname === `/incidents/${incident.id}`);
  await page.getByRole('button', { name: 'Stab', exact: true }).click();

  await page.locator('input[type="file"]').setInputFiles({
    name: 'pixel.png',
    mimeType: 'image/png',
    buffer: PNG,
  });
  await page.getByRole('button', { name: 'Ladda upp', exact: true }).click();
  await expect(page.getByText('Väntar på uppladdning')).toBeVisible({ timeout: 10_000 });

  // Upload the queued bytes.
  await page.getByRole('button', { name: 'Försök igen' }).click();
  await expect(page.getByText('Uppladdad', { exact: true })).toBeVisible({ timeout: 10_000 });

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

  // Path traversal is refused outright.
  const traversal = await page.request.get('/api/attachments/..%2F..%2Fetc%2Fpasswd');
  expect(traversal.status()).toBe(400);
});
