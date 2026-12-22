// First login with a temporary password: the user must be taken to the
// change-password form (not stuck in a redirect loop), change the password,
// and land on the home page.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';

const here = dirname(fileURLToPath(import.meta.url));

test('first login forces a password change, then shows the home page', async ({ page }) => {
  const creds = JSON.parse(
    readFileSync(join(here, '..', '.auth', 'credentials.json'), 'utf8'),
  ) as { staffUsername: string; staffTempPassword: string };

  await page.goto('/login');
  await page.locator('input[type="text"]').fill(creds.staffUsername);
  await page.locator('input[type="password"]').fill(creds.staffTempPassword);
  await page.locator('button[type="submit"]').click();

  await expect(page.getByRole('heading', { name: 'Byt lösenord' })).toBeVisible();
  await expect(page).toHaveURL(/\/change-password$/);

  const fields = page.locator('input[type="password"]');
  await fields.nth(0).fill(creds.staffTempPassword);
  await fields.nth(1).fill('Staff-e2e-changed-2026');
  await fields.nth(2).fill('Staff-e2e-changed-2026');
  await page.locator('button[type="submit"]').click();

  await expect(page.locator('h1')).toContainText('Välkommen');
});
