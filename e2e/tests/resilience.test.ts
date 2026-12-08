// E1 — server and database crashes while the browser is writing.
//
// A single user writes 50 log entries through the UI (one every ~400 ms).
// After about 20, the container is SIGKILLed (like a power cut); 5 s later it
// is started again. After the loop and a settle period the server must hold
// exactly 50 entries (no loss, no duplicates), and the browser's outbox
// must be empty.
//
// Entries are typed through the real UI. Local writes never depend on the
// server, so the loop is unaffected by the outage; the sync engine has to
// recover by itself (retry on its own timer / online / focus triggers).

import { test, expect, type Page } from '@playwright/test';
import {
  PASSWORD,
  createFixture,
  ensureStarted,
  killService,
  loginAs,
  openIncidentWorkspace,
  outboxCount,
  pullAll,
  startedAt,
  waitHealthy,
  writeLogEntry,
} from '../lib/helpers.js';

const TOTAL = 50;
const KILL_AFTER = 20;

async function runScenario(
  service: 'api' | 'db',
  page: Page,
  browser: import('@playwright/test').Browser,
): Promise<void> {
  const sfx = `${service}-${Date.now()}`;
  const nameA = `e1-res-a-${sfx}`;
  const { incidentId, userA } = await createFixture(page, nameA, `e1-res-b-${sfx}`, `E1 ${sfx}`);

  const ctx = await browser.newContext();
  const pageA = await ctx.newPage();
  await loginAs(pageA, nameA, PASSWORD);
  await openIncidentWorkspace(pageA, incidentId);
  await pageA.getByRole('button', { name: 'Logg', exact: true }).click();

  const prefix = `E1-${sfx}-`;
  let outage: Promise<void> | null = null;
  const startedBefore = startedAt(service);

  for (let i = 1; i <= TOTAL; i++) {
    await writeLogEntry(pageA, `${prefix}${String(i).padStart(2, '0')}`);
    await pageA.waitForTimeout(400);
    if (i === KILL_AFTER) {
      outage = (async () => {
        killService(service);
        await new Promise((r) => setTimeout(r, 5_000));
        ensureStarted(service);
      })();
    }
  }
  await outage;

  // The service must be back on its own (restart policy) within 60 s.
  await waitHealthy(service, 60_000);
  // The kill really happened: the container started again.
  expect(startedAt(service)).not.toBe(startedBefore);
  if (service === 'db') await waitHealthy('api', 60_000);

  // Settle: nudge the sync triggers, then wait for the outbox to drain.
  await pageA.evaluate(() => window.dispatchEvent(new Event('online')));
  await pageA.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
  await expect
    .poll(
      async () => {
        await pageA.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
        return outboxCount(pageA, userA);
      },
      { timeout: 90_000, intervals: [2_000] },
    )
    .toBe(0);

  const mine = (await pullAll(page, incidentId)).filter(
    (r) => r.entityType === 'log_entry' && String(r.payload.text).startsWith(prefix),
  );
  expect(mine).toHaveLength(TOTAL);
  expect(new Set(mine.map((r) => r.entityId)).size).toBe(TOTAL);
  expect(new Set(mine.map((r) => r.id)).size).toBe(TOTAL);
  expect(new Set(mine.map((r) => String(r.payload.text))).size).toBe(TOTAL);

  await ctx.close();
}

test.describe.configure({ mode: 'serial' });

test('50 entries survive the API being killed mid-sync', async ({ browser, page }) => {
  test.setTimeout(300_000);
  await runScenario('api', page, browser);
});

test('50 entries survive the database being killed mid-sync; the API recovers on its own', async ({
  browser,
  page,
}) => {
  test.setTimeout(300_000);
  await runScenario('db', page, browser);
});
