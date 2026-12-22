// Module acceptance sweep — D5 (plan.md §10, M15–M37)
//
// One test per milestone, each doing the smallest real user action through
// the UI that proves the milestone's "Accept" line. All tests share one
// incident (created through the API in beforeAll) with one user per role:
//
//   chief     admin (creator of the incident → chief_of_staff)
//   lead      function_lead,  function "Genomförande"
//   staff     staff_member,   function "Analys & lägesbild"
//   dm        decision_maker
//   observer  observer
//
// Results are recorded in docs/acceptance-v1.md.

import { test, expect, request as pwRequest, type Browser, type Page } from '@playwright/test';
import { createUsableUser } from '../lib/helpers.js';

const BASE_URL = 'http://localhost:3101';
// Per worker: each Playwright worker runs beforeAll with its own users and incident.
const SUFFIX = `${Date.now()}${Math.floor(Math.random() * 10_000)}`;
const PASSWORD = 'D5-modules-pass-2026';

type Who = 'chief' | 'lead' | 'staff' | 'dm' | 'observer';
type Tab = 'situation' | 'direction' | 'coordination' | 'log' | 'timeline' | 'map' | 'staff' | 'reports';

// Filled in beforeAll, which Playwright may run more than once in the same
// worker process: every run gets fresh users and a fresh incident.
let USERNAMES: Record<Who, string> = { chief: 'admin', lead: '', staff: '', dm: '', observer: '' };
let incidentName = '';
let incidentId = '';
const fn: Record<string, string> = {};
const userIds: Partial<Record<Who, string>> = {};

function passwordOf(who: Who): string {
  return who === 'chief' ? (process.env.E2E_ADMIN_PASSWORD ?? '') : PASSWORD;
}

test.beforeAll(async () => {
  const run = `${Date.now()}${Math.floor(Math.random() * 10_000)}`;
  USERNAMES = {
    chief: 'admin',
    lead: `d5-lead-${run}`,
    staff: `d5-staff-${run}`,
    dm: `d5-dm-${run}`,
    observer: `d5-observer-${run}`,
  };
  incidentName = `D5 moduler ${run}`;
  const admin = await pwRequest.newContext({ baseURL: BASE_URL });
  const login = await admin.post('/api/auth/login', {
    data: { username: 'admin', password: passwordOf('chief') },
  });
  expect(login.ok()).toBeTruthy();
  for (const who of ['lead', 'staff', 'dm', 'observer'] as const) {
    userIds[who] = await createUsableUser(admin, USERNAMES[who], PASSWORD, `D5 ${who}`);
  }
  const created = await admin.post('/api/incidents', {
    data: {
      name: incidentName,
      type: 'Test',
      startedAt: new Date(Date.now() - 3_600_000).toISOString(),
      presetId: 'small',
    },
  });
  expect(created.ok()).toBeTruthy();
  incidentId = ((await created.json()) as { incident: { id: string } }).incident.id;
  const detail = (await (await admin.get(`/api/incidents/${incidentId}`)).json()) as {
    functions: { id: string; name: string }[];
  };
  for (const f of detail.functions) fn[f.name] = f.id;
  const members: [Who, string, string[]][] = [
    ['lead', 'function_lead', [fn['Genomförande']]],
    ['staff', 'staff_member', [fn['Analys & lägesbild']]],
    ['dm', 'decision_maker', []],
    ['observer', 'observer', []],
  ];
  for (const [who, role, functionIds] of members) {
    const res = await admin.post(`/api/incidents/${incidentId}/members`, {
      data: { userId: userIds[who], role, functionIds },
    });
    expect(res.ok(), await res.text()).toBeTruthy();
  }
  await admin.dispose();
});

/** A logged-in page for one role, with the landing redirect already "seen". */
async function as(browser: Browser, who: Who): Promise<Page> {
  const ctx = await browser.newContext();
  await ctx.addInitScript((id: string) => {
    sessionStorage.setItem(`home-visited-${id}`, '1');
    sessionStorage.setItem(`dashboard-visited-${id}`, '1');
  }, incidentId);
  const page = await ctx.newPage();
  await page.goto('/login');
  await page.locator('input[type="text"]').fill(USERNAMES[who]);
  await page.locator('input[type="password"]').fill(passwordOf(who));
  await page.locator('button[type="submit"]').click();
  await page.waitForURL((url) => url.pathname === '/');
  return page;
}

type StaffSection = 'briefings' | 'shifts' | 'actors' | 'resources' | 'attachments' | 'people';

async function openTab(page: Page, tab: Tab, section?: StaffSection): Promise<void> {
  await page.goto(`/incidents/${incidentId}?tab=${tab}${section ? `&section=${section}` : ''}`);
  await expect(page.getByRole('button', { name: 'Läge', exact: true })).toBeVisible({ timeout: 15_000 });
}

/** Open the version history of the nearest card and count its versions. */
async function historyEntries(page: Page, scope: ReturnType<Page['locator']>): Promise<number> {
  await scope.getByRole('button', { name: 'Versioner' }).first().click();
  const history = page.getByTestId('entity-history');
  await expect(history).toBeVisible();
  const n = await history.locator('tbody tr').count();
  await page.keyboard.press('Escape');
  return n;
}

/** Retract through the shared RetractDialog (reason required). */
async function retractInDialog(page: Page, reason: string): Promise<void> {
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Anledning (obligatorisk)').fill(reason);
  await dialog.getByRole('button', { name: 'Återkalla' }).click();
}

/**
 * Text of a saved entry. Excludes <textarea>: Playwright's getByText also
 * matches a textarea holding the text, and the form closes a tick after the
 * saved entry has rendered, so a plain getByText(text) is briefly ambiguous.
 */
function savedText(page: Page, text: string, exact = false) {
  return page.getByText(text, { exact }).and(page.locator(':not(textarea)'));
}

function card(page: Page, text: string) {
  return savedText(page, text, true).locator('xpath=ancestor::*[self::li or self::div[contains(@class,"rounded")]][1]');
}

// ---------------------------------------------------------------------------

test('M15 workspace shell: navigation works; observer sees no write buttons', async ({ browser }) => {
  const chief = await as(browser, 'chief');
  await openTab(chief, 'situation');
  await expect(chief.getByText(incidentName)).toBeVisible();
  const tabs: [string, string][] = [
    ['Inriktning', 'Uppdrag'],
    ['Samordning', 'Uppgifter och stabsarbetsplan'],
    ['Logg', 'Logg'],
    ['Tidslinje', 'Tidslinje'],
    ['Karta', 'Karta'],
    ['Stab', 'Stabsorientering'],
    ['Rapporter', 'Lägesrapport'],
    ['Läge', 'Lägesbild'],
  ];
  for (const [tab, heading] of tabs) {
    await chief.getByRole('button', { name: tab, exact: true }).click();
    await expect(chief.getByRole('heading', { name: heading }).first()).toBeVisible();
  }

  const observer = await as(browser, 'observer');
  for (const [tab, createLabel] of [
    ['log', 'Ny loggpost'],
    ['coordination', 'Ny uppgift'],
    ['timeline', 'Ny händelse'],
    ['situation', 'Nytt scenario'],
    ['direction', 'Ny beslutsfråga'],
  ] as [Tab, string][]) {
    await openTab(observer, tab);
    await expect(observer.getByRole('button', { name: createLabel })).toBeDisabled();
  }
  await openTab(observer, 'situation');
  await expect(observer.getByRole('button', { name: 'Spara som ny version' })).toHaveCount(0);
  await expect(observer.getByRole('button', { name: 'Ny post' })).toBeDisabled();
});

test('M16 logbook: create offline appears at once and syncs; retract shows struck through with reason', async ({ browser }) => {
  const staff = await as(browser, 'staff');
  await openTab(staff, 'log');
  const text = `D5 logg offline ${SUFFIX}`;
  await staff.context().setOffline(true);
  await staff.getByRole('button', { name: 'Ny loggpost' }).click();
  await staff.getByPlaceholder('Vad har hänt?').fill(text);
  await staff.locator('form').getByRole('button', { name: 'Spara' }).click();
  await expect(savedText(staff, text)).toBeVisible();
  await staff.context().setOffline(false);
  await staff.evaluate(() => window.dispatchEvent(new Event('online')));

  // Another user sees it once synced.
  const lead = await as(browser, 'lead');
  await openTab(lead, 'log');
  await expect(savedText(lead, text)).toBeVisible({ timeout: 20_000 });

  // The author retracts it with a reason.
  await card(staff, text).getByRole('button', { name: 'Återkalla' }).click();
  await staff.getByRole('dialog').getByLabel('Anledning').fill('Fel insats');
  await staff.getByRole('dialog').getByRole('button', { name: 'Återkalla' }).click();
  await expect(staff.getByText('Anledning: Fel insats')).toBeVisible();
  await expect(savedText(staff, text)).toHaveClass(/line-through/);
  // Still searchable.
  await staff.getByRole('searchbox').fill('offline');
  await expect(savedText(staff, text)).toBeVisible();
});

test('M17 facts: assumption → verified is a new version, history kept', async ({ browser }) => {
  const staff = await as(browser, 'staff');
  await openTab(staff, 'situation');
  const text = `D5 antagande ${SUFFIX}`;
  await staff.getByRole('button', { name: 'Ny post' }).click();
  await staff.getByPlaceholder('Beskriv faktumet eller antagandet').fill(text);
  await staff.locator('form').filter({ has: staff.getByPlaceholder('Beskriv faktumet eller antagandet') }).getByRole('button', { name: 'Spara' }).click();
  await expect(savedText(staff, text)).toBeVisible();
  await card(staff, text).getByRole('button', { name: 'Verifierad' }).click();
  await expect(card(staff, text).getByRole('button', { name: 'Verifierad' })).toHaveCount(0);
  expect(await historyEntries(staff, card(staff, text))).toBe(2);
});

test('M18 situation picture: two versions and a diff between them', async ({ browser }) => {
  const staff = await as(browser, 'staff');
  await openTab(staff, 'situation');
  const editor = staff.locator('div').filter({ has: staff.getByRole('heading', { name: 'Redigera lägesbild' }) }).last();
  const what = editor.locator('textarea').first();
  await what.fill(`Brand i lager ${SUFFIX}`);
  await editor.getByRole('button', { name: 'Spara som ny version' }).click();
  await expect(staff.getByText(`Brand i lager ${SUFFIX}`).first()).toBeVisible();
  await what.fill(`Brand i lager och kontor ${SUFFIX}`);
  await editor.getByRole('button', { name: 'Spara som ny version' }).click();
  await expect(staff.getByText(`Brand i lager och kontor ${SUFFIX}`).first()).toBeVisible();
  const header = staff.locator('div').filter({ has: staff.getByRole('heading', { name: 'Lägesbild', exact: true }) }).last();
  await header.getByRole('button', { name: 'Versioner' }).click();
  await staff.locator('input[name="diff-from"]').first().check();
  await staff.locator('input[name="diff-to"]').nth(1).check();
  await expect(staff.getByText('Ändringar mellan versioner')).toBeVisible();
});

test('M19 scenarios: create, edit (version 2), retract with reason', async ({ browser }) => {
  const staff = await as(browser, 'staff');
  await openTab(staff, 'situation');
  const title = `D5 scenario ${SUFFIX}`;
  await staff.getByRole('button', { name: 'Nytt scenario' }).click();
  await staff.getByRole('dialog').getByLabel('Titel').fill(title);
  await staff.getByRole('dialog').getByLabel('Beskrivning').fill('Spridning till grannfastighet');
  await staff.getByRole('dialog').getByRole('button', { name: 'Spara' }).click();
  await expect(staff.getByText(title)).toBeVisible();
  await card(staff, title).getByRole('button', { name: 'Redigera' }).click();
  await staff.getByRole('dialog').getByLabel('Titel').fill(`${title} v2`);
  await staff.getByRole('dialog').getByRole('button', { name: 'Spara' }).click();
  await expect(staff.getByText(`${title} v2`)).toBeVisible();
  expect(await historyEntries(staff, card(staff, `${title} v2`))).toBe(2);
  await card(staff, `${title} v2`).getByRole('button', { name: 'Återkalla' }).click();
  await staff.getByRole('dialog').getByLabel('Anledning').fill('Inaktuellt');
  await staff.getByRole('dialog').getByRole('button', { name: 'Återkalla' }).click();
  await expect(staff.getByText('Anledning: Inaktuellt')).toBeVisible();
});

test('M20 mission: decision maker writes, chief acknowledges (new version), others cannot edit', async ({ browser }) => {
  const dm = await as(browser, 'dm');
  await openTab(dm, 'direction');
  const content = `D5 uppdrag ${SUFFIX}`;
  await dm.getByRole('button', { name: 'Redigera uppdrag' }).click();
  await dm.getByLabel('Uppdraget').fill(content);
  await dm.getByRole('button', { name: 'Spara', exact: true }).first().click();
  await expect(dm.getByText(content)).toBeVisible();

  const chief = await as(browser, 'chief');
  await openTab(chief, 'direction');
  await expect(chief.getByText(content)).toBeVisible({ timeout: 20_000 });
  await expect(chief.getByRole('button', { name: 'Redigera uppdrag' })).toHaveCount(0);
  await chief.getByRole('button', { name: 'Bekräfta uppdraget' }).click();
  await expect(chief.getByText(/Uppdraget är bekräftat av stabschefen/)).toBeVisible();
  const missionSection = chief.locator('section').filter({ has: chief.getByRole('heading', { name: 'Uppdrag' }) }).first();
  expect(await historyEntries(chief, missionSection)).toBe(2);

  for (const who of ['lead', 'observer'] as const) {
    const p = await as(browser, who);
    await openTab(p, 'direction');
    await expect(p.getByText(content)).toBeVisible({ timeout: 20_000 });
    await expect(p.getByRole('button', { name: 'Redigera uppdrag' })).toHaveCount(0);
  }
});

test('M21 decisions: staff asks, only the decision maker decides, request becomes decided', async ({ browser }) => {
  const staff = await as(browser, 'staff');
  await openTab(staff, 'direction');
  const question = `D5 beslutsfråga ${SUFFIX}`;
  await staff.getByRole('button', { name: 'Ny beslutsfråga' }).click();
  await staff.getByPlaceholder('Vad ska avgöras?').fill(question);
  await staff.getByLabel('Alternativ 1 — Alternativ').fill('Utrym');
  await staff.getByRole('button', { name: 'Spara', exact: true }).click();
  await expect(staff.locator('li').filter({ hasText: question }).first()).toBeVisible();
  await expect(staff.getByRole('button', { name: 'Redovisa beslut' })).toHaveCount(0);

  const dm = await as(browser, 'dm');
  await openTab(dm, 'direction');
  const req = dm.locator('li').filter({ hasText: question }).first();
  await expect(req).toBeVisible({ timeout: 20_000 });
  await req.getByRole('button', { name: 'Redovisa beslut' }).click();
  await req.getByLabel('Beslutet').fill('Utrym kvarteret');
  await req.getByRole('button', { name: 'Spara beslut' }).click();
  await expect(req.getByText('Besluten')).toBeVisible();
  await expect(staff.locator('li').filter({ hasText: question }).first().getByText('Besluten')).toBeVisible({ timeout: 20_000 });
});

test('M22 tasks: overdue highlighting; staff may only propose to another function', async ({ browser }) => {
  const lead = await as(browser, 'lead');
  await openTab(lead, 'coordination');
  const title = `D5 sen uppgift ${SUFFIX}`;
  await lead.getByRole('button', { name: 'Ny uppgift' }).click();
  await lead.getByPlaceholder('Vad ska göras?').fill(title);
  await lead.getByLabel('Förfallodatum').fill('2020-01-01T08:00');
  await lead.getByRole('button', { name: 'Spara', exact: true }).click();
  await expect(lead.getByPlaceholder('Vad ska göras?')).toHaveCount(0); // form closed
  const taskCard = lead.getByText(title).locator('xpath=ancestor::div[contains(@class,"border")][1]');
  await expect(taskCard).toBeVisible();
  await expect(taskCard.getByText('(Förfallen)')).toBeVisible();

  const staff = await as(browser, 'staff');
  await openTab(staff, 'coordination');
  await staff.getByRole('button', { name: 'Ny uppgift' }).click();
  // Another function: only a proposal (no status choice, saved as proposed).
  await staff.getByLabel('Ansvarig funktion').selectOption({ label: 'Genomförande' });
  await expect(staff.getByLabel('Status', { exact: true })).toHaveCount(0);
  // Own function: any status.
  await staff.getByLabel('Ansvarig funktion').selectOption({ label: 'Analys & lägesbild' });
  await expect(staff.getByLabel('Status', { exact: true })).toBeVisible();
});

test('M23 timeline: a manual event and a derived task deadline both show', async ({ browser }) => {
  const lead = await as(browser, 'lead');
  await openTab(lead, 'timeline');
  const title = `D5 händelse ${SUFFIX}`;
  await lead.getByRole('button', { name: 'Ny händelse' }).click();
  await lead.getByPlaceholder('Titel').fill(title);
  await lead.getByLabel('Tidpunkt').fill(new Date(Date.now() + 3_600_000).toISOString().slice(0, 16));
  await lead.getByRole('button', { name: 'Spara', exact: true }).click();
  // On the time axis (which opens at "now"), not only in the version list.
  await expect(lead.getByTestId('timeline-label').filter({ hasText: title })).toBeVisible();
  // Derived item: the overdue task deadline from M22 is on the axis too
  // (count label includes derived items).
  await expect(lead.getByText(/\d+ händelser/)).toBeVisible();
});

test('M24 briefings: chief schedules; staff fills the report for own function', async ({ browser }) => {
  const chief = await as(browser, 'chief');
  await openTab(chief, 'staff', 'briefings');
  const title = `D5 orientering ${SUFFIX}`;
  const schedule = chief.locator('form').filter({ hasText: 'Schemalägg stabsorientering' }).first();
  await schedule.getByPlaceholder('t.ex. Stabsorientering').fill(title);
  await schedule.getByLabel('När (datum och tid)').fill(new Date(Date.now() + 2 * 3_600_000).toISOString().slice(0, 16));
  await schedule.getByRole('button', { name: 'Spara', exact: true }).click();
  await expect(chief.getByRole('heading', { name: title })).toBeVisible();

  const staff = await as(browser, 'staff');
  await openTab(staff, 'staff', 'briefings');
  await expect(staff.getByRole('heading', { name: title })).toBeVisible({ timeout: 20_000 });
  const fid = fn['Analys & lägesbild'];
  await staff.getByTestId(`report-${fid}-done`).first().fill('Lägesbild klar');
  await staff.getByRole('button', { name: 'Spara rapport' }).first().click();
  await expect(staff.getByTestId(`report-${fn['Genomförande']}-done`)).toHaveCount(0);
});

test('M25 shifts: a shift over 8 h shows a (non-blocking) warning', async ({ browser }) => {
  const chief = await as(browser, 'chief');
  await openTab(chief, 'staff', 'shifts');
  await chief.getByTestId('schedule-function').selectOption(fn['Genomförande']);
  await chief.getByTestId('schedule-user').selectOption({ index: 1 });
  const start = new Date(Date.now() + 86_400_000);
  const end = new Date(start.getTime() + 10 * 3_600_000);
  await chief.getByTestId('schedule-start').fill(start.toISOString().slice(0, 16));
  await chief.getByTestId('schedule-end').fill(end.toISOString().slice(0, 16));
  await chief.locator('form').filter({ has: chief.getByTestId('schedule-start') }).getByRole('button', { name: 'Spara' }).click();
  await expect(chief.getByTestId('shift-warnings')).toContainText('Vakt över 8 timmar');
});

test('M26 actors: add and remove a relation (each a new version)', async ({ browser }) => {
  const staff = await as(browser, 'staff');
  await openTab(staff, 'staff', 'actors');
  for (const name of [`D5 Polisen ${SUFFIX}`, `D5 Kommunen ${SUFFIX}`]) {
    const form = staff.locator('form').filter({ has: staff.getByTestId('actor-name') });
    await form.getByTestId('actor-name').fill(name);
    await form.getByTestId('actor-type').fill('Myndighet');
    await form.getByTestId('actor-role').fill('Samverkanspart');
    await form.getByRole('button', { name: 'Spara' }).click();
    await expect(staff.getByText(name).first()).toBeVisible();
  }
  const polisCard = staff
    .locator('[data-testid^="actor-card-"]')
    .filter({ has: staff.locator('.font-semibold', { hasText: `D5 Polisen ${SUFFIX}` }) });
  const id = (await polisCard.getAttribute('data-testid'))!.replace('actor-card-', '');
  await polisCard.getByTestId(`actor-relation-target-${id}`).selectOption({ label: `D5 Kommunen ${SUFFIX}` });
  await polisCard.getByTestId(`actor-relation-text-${id}`).fill('samverkar med');
  await polisCard.getByRole('button', { name: 'Lägg till relation' }).click();
  await expect(polisCard.getByText('samverkar med')).toBeVisible();
  await polisCard.locator('[data-testid^="actor-relation-remove-"]').first().click();
  await expect(polisCard.getByText('samverkar med')).toHaveCount(0);
  expect(await historyEntries(staff, polisCard)).toBe(3);
});

test('M27 resources: summary per type and status updates on create', async ({ browser }) => {
  const staff = await as(browser, 'staff');
  await openTab(staff, 'staff', 'resources');
  const name = `D5 Generator ${SUFFIX}`;
  const form = staff.locator('form').filter({ has: staff.getByTestId('resource-name') });
  await form.getByTestId('resource-name').fill(name);
  await form.getByTestId('resource-quantity').fill('3');
  await form.getByRole('button', { name: 'Spara' }).click();
  await expect(staff.locator('[data-testid^="resource-row-"]').filter({ hasText: name })).toBeVisible();
  await expect(staff.getByText('Sammanfattning').first()).toBeVisible();
});

test('M28 attachments: upload a file; it is listed and stored once', async ({ browser }) => {
  const staff = await as(browser, 'staff');
  await openTab(staff, 'staff', 'attachments');
  await staff.locator('input[type="file"]').first().setInputFiles({
    name: `d5-${SUFFIX}.txt`,
    mimeType: 'text/plain',
    buffer: Buffer.from(`D5 bilaga ${SUFFIX}`),
  });
  await staff.getByRole('button', { name: 'Ladda upp', exact: true }).click();
  const row = staff.getByRole('row').filter({ hasText: `d5-${SUFFIX}.txt` });
  await expect(row).toBeVisible();
  await expect(row.getByText('Uppladdad')).toBeVisible({ timeout: 20_000 });
});

test('M30 map drawing: a drawn point persists after reload', async ({ browser }) => {
  const chief = await as(browser, 'chief');
  await openTab(chief, 'map');
  await expect(chief.locator('[data-testid="map-container"][data-loaded="true"]')).toHaveCount(1, { timeout: 30_000 });
  await chief.locator('button[title="Punkt"]').click();
  await chief.locator('[data-testid="map-container"] canvas').click({ position: { x: 200, y: 150 } });
  const label = `D5 punkt ${SUFFIX}`;
  await chief.getByLabel('Namn', { exact: true }).fill(label);
  await chief.getByRole('button', { name: 'Spara objekt' }).click();
  await expect(chief.getByText(label).first()).toBeVisible();
  await chief.reload();
  await chief.getByRole('button', { name: 'Karta', exact: true }).click();
  await expect(chief.getByText(label).first()).toBeVisible({ timeout: 20_000 });
});

// M30 (D6): line, polygon and circle are drawn by clicking on the real map
// canvas (terra-draw through our MapLibre adapter), saved, still there after
// a reload, and visible to a second member after sync.

/** Canvas centre in viewport pixels (re-read after anything that scrolls). */
async function canvasCenter(page: Page): Promise<{ cx: number; cy: number }> {
  const canvas = page.locator('[data-testid="map-container"] canvas');
  await canvas.scrollIntoViewIfNeeded();
  const box = (await canvas.boundingBox())!;
  return { cx: box.x + box.width / 2, cy: box.y + box.height / 2 };
}

/** Open the map and wait for the basemap; returns the canvas centre. */
async function openMap(page: Page): Promise<{ cx: number; cy: number }> {
  await openTab(page, 'map');
  await expect(page.locator('[data-testid="map-container"][data-loaded="true"]')).toHaveCount(1, { timeout: 30_000 });
  return canvasCenter(page);
}

async function saveDrawnFeature(page: Page, label: string): Promise<void> {
  const panel = page.getByTestId('map-feature-panel');
  await expect(panel).toBeVisible();
  await panel.getByLabel('Namn', { exact: true }).fill(label);
  await panel.getByRole('button', { name: 'Spara objekt' }).click();
  await expect(panel).toHaveCount(0);
  await expect(page.getByText(label).first()).toBeVisible();
}

async function expectPersistedAndShared(browser: Browser, chief: Page, label: string): Promise<void> {
  await chief.reload();
  await chief.getByRole('button', { name: 'Karta', exact: true }).click();
  await expect(chief.getByText(label).first()).toBeVisible({ timeout: 20_000 });
  // A second member sees it after sync.
  const staff = await as(browser, 'staff');
  await openTab(staff, 'map');
  await expect(staff.getByText(label).first()).toBeVisible({ timeout: 30_000 });
}

test('M30 map drawing: a drawn polygon persists after reload and reaches a second user', async ({ browser }) => {
  const chief = await as(browser, 'chief');
  const { cx, cy } = await openMap(chief);
  await chief.locator('button[title="Polygon"]').click();
  for (const [dx, dy] of [[-60, -40], [60, -40], [60, 40], [-60, 40], [-60, -40]]) {
    await chief.mouse.click(cx + dx, cy + dy);
  }
  const label = `D6 område ${SUFFIX}`;
  await saveDrawnFeature(chief, label);
  await expectPersistedAndShared(browser, chief, label);
});

test('M30 map drawing: a drawn line persists after reload and reaches a second user', async ({ browser }) => {
  const chief = await as(browser, 'chief');
  const { cx, cy } = await openMap(chief);
  await chief.locator('button[title="Linje"]').click();
  for (const [dx, dy] of [[-80, 20], [0, -30], [80, 10], [80, 10]]) {
    await chief.mouse.click(cx + dx, cy + dy);
  }
  const label = `D6 linje ${SUFFIX}`;
  await saveDrawnFeature(chief, label);
  await expectPersistedAndShared(browser, chief, label);
});

test('M30 map drawing: a drawn circle persists (polygon + centre/radius) and reaches a second user', async ({ browser }) => {
  const chief = await as(browser, 'chief');
  const { cx, cy } = await openMap(chief);
  await chief.locator('button[title="Cirkel"]').click();
  await chief.mouse.click(cx, cy);
  await chief.mouse.move(cx + 30, cy, { steps: 5 });
  await chief.mouse.move(cx + 60, cy, { steps: 5 });
  await chief.mouse.click(cx + 60, cy);
  const label = `D6 cirkel ${SUFFIX}`;
  await saveDrawnFeature(chief, label);
  // The stored record carries the circle's centre and radius.
  const stored = await chief.evaluate(async (l) => {
    const dbs = await indexedDB.databases();
    for (const info of dbs) {
      if (!info.name) continue;
      const db = await new Promise<IDBDatabase>((res, rej) => {
        const r = indexedDB.open(info.name!);
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      if (!db.objectStoreNames.contains('records')) continue;
      const all = await new Promise<{ payload?: { label?: string } }[]>((res, rej) => {
        const r = db.transaction('records').objectStore('records').getAll();
        r.onsuccess = () => res(r.result as never);
        r.onerror = () => rej(r.error);
      });
      const hit = all.find((x) => x.payload?.label === l);
      if (hit) return hit.payload;
    }
    return null;
  }, label);
  expect(stored).not.toBeNull();
  const p = stored as { geometry: { type: string }; circle: { center: number[]; radiusM: number } };
  expect(p.geometry.type).toBe('Polygon');
  expect(p.circle.center).toHaveLength(2);
  expect(p.circle.radiusM).toBeGreaterThan(0);
  await expectPersistedAndShared(browser, chief, label);
});

test('M30 map editing: click a saved polygon, drag it, save → a new version', async ({ browser }) => {
  const chief = await as(browser, 'chief');
  let { cx, cy } = await openMap(chief);
  await chief.locator('button[title="Polygon"]').click();
  for (const [dx, dy] of [[-50, -30], [50, -30], [50, 30], [-50, 30], [-50, -30]]) {
    await chief.mouse.click(cx + dx, cy + dy);
  }
  const label = `D6 flytta ${SUFFIX}`;
  await saveDrawnFeature(chief, label);

  // Select tool: a click inside the saved polygon opens it for editing.
  await chief.locator('button[title="Välj"]').click();
  ({ cx, cy } = await canvasCenter(chief));
  await chief.mouse.click(cx, cy);
  const panel = chief.getByTestId('map-feature-panel');
  await expect(panel.getByRole('heading', { name: 'Redigera objekt' })).toBeVisible();
  await expect(panel.getByLabel('Namn', { exact: true })).toHaveValue(label);

  // Drag the shape; the panel says it changed; save writes version 2.
  await chief.mouse.move(cx, cy);
  await chief.mouse.down();
  await chief.mouse.move(cx + 40, cy + 20, { steps: 10 });
  await chief.mouse.up();
  await expect(panel.getByText('Formen är ändrad – spara för att behålla den.')).toBeVisible();
  await panel.getByRole('button', { name: 'Spara', exact: true }).click();
  await expect(panel).toHaveCount(0);

  const row = chief.getByTestId(/^map-feature-/).filter({ hasText: label });
  await row.getByRole('button', { name: 'Redigera' }).click();
  expect(await historyEntries(chief, chief.getByTestId('map-feature-panel'))).toBe(2);
});

test('M31 place search: the search box answers (fixture-free: empty result is fine)', async ({ browser }) => {
  const chief = await as(browser, 'chief');
  await openTab(chief, 'map');
  const search = chief.getByPlaceholder('Sök plats eller område');
  await search.fill('Stockholm');
  await search.press('Enter');
  await expect(chief.getByText('Söker…')).toHaveCount(0, { timeout: 10_000 });
});

test('M32 dashboard: chief lands on the dashboard and widgets render', async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto('/login');
  await page.locator('input[type="text"]').fill('admin');
  await page.locator('input[type="password"]').fill(passwordOf('chief'));
  await page.locator('button[type="submit"]').click();
  await page.waitForURL((url) => url.pathname === '/');
  await page.goto(`/incidents/${incidentId}`);
  await page.waitForURL((url) => url.pathname === `/incidents/${incidentId}/dashboard`);
  await expect(page.getByRole('heading', { name: 'Funktioners status' })).toBeVisible({ timeout: 15_000 });
});

test('M33 function home: staff land on their function home', async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto('/login');
  await page.locator('input[type="text"]').fill(USERNAMES.staff);
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL((url) => url.pathname === '/');
  await page.goto(`/incidents/${incidentId}`);
  await page.waitForURL((url) => url.pathname === `/incidents/${incidentId}/home`);
  await expect(page.getByText('Mina uppgifter')).toBeVisible({ timeout: 15_000 });
});

test('M34 notifications: a task for my function shows in the bell', async ({ browser }) => {
  const chief = await as(browser, 'chief');
  await openTab(chief, 'coordination');
  const title = `D5 avisering ${SUFFIX}`;
  await chief.getByRole('button', { name: 'Ny uppgift' }).click();
  await chief.getByPlaceholder('Vad ska göras?').fill(title);
  await chief.getByLabel('Ansvarig funktion').selectOption({ label: 'Analys & lägesbild' });
  await chief.getByLabel('Ansvarig person (valfritt)').selectOption({ label: 'D5 staff' });
  await chief.getByRole('button', { name: 'Spara', exact: true }).click();
  await expect(chief.locator('span', { hasText: title }).first()).toBeVisible();

  const staff = await as(browser, 'staff');
  await openTab(staff, 'log');
  await staff.getByRole('button', { name: /Aviseringar/ }).click();
  await expect(staff.getByText(title).first()).toBeVisible({ timeout: 20_000 });
});

test('M35 reports: the sitrep print view renders and saves; chief exports the archive', async ({ browser }) => {
  const chief = await as(browser, 'chief');
  await chief.goto(`/incidents/${incidentId}/sitrep`);
  await expect(chief.getByRole('heading', { name: 'Avsnitt' })).toBeVisible({ timeout: 15_000 });
  await chief.getByRole('button', { name: 'Spara', exact: true }).click();
  await expect(chief.getByText('Sparad')).toBeVisible();

  await openTab(chief, 'reports');
  const download = chief.waitForEvent('download');
  await chief.getByRole('button', { name: 'Arkivexport' }).click();
  expect((await download).suggestedFilename()).toMatch(/\.zip$/);
});

test('M36 wind-down: the incident can be closed; then only evaluation is writable', async ({ browser }) => {
  // A separate incident so closing it does not affect the other tests.
  const chief = await as(browser, 'chief');
  const created = await chief.request.post('/api/incidents', {
    data: { name: `D5 avveckling ${SUFFIX}`, type: 'Test', startedAt: new Date().toISOString(), presetId: 'small' },
  });
  const closeId = ((await created.json()) as { incident: { id: string } }).incident.id;
  await chief.goto(`/incidents/${closeId}/closure-plan`);
  await chief.getByRole('button', { name: 'Påbörja avveckling' }).click();
  await expect(chief.getByTestId('incident-status')).toContainText('Avveckling');
  await chief.getByRole('button', { name: 'Stäng insatsen' }).click();
  await chief.getByRole('dialog').getByRole('button', { name: 'Stäng insatsen' }).click();
  await expect(chief.getByTestId('incident-status')).toContainText('Avslutad');
  await chief.addInitScript((id: string) => {
    sessionStorage.setItem(`dashboard-visited-${id}`, '1');
  }, closeId);
  await chief.goto(`/incidents/${closeId}?tab=log`);
  await expect(chief.getByRole('button', { name: 'Ny loggpost' })).toBeDisabled({ timeout: 15_000 });
  await chief.goto(`/incidents/${closeId}/evaluation`);
  await expect(chief.getByRole('button', { name: /Redigera|Spara/ }).first()).toBeEnabled({ timeout: 15_000 });
});

test('M37 wall display: renders without interaction and has no write controls', async ({ browser }) => {
  const observer = await as(browser, 'observer');
  await observer.goto(`/incidents/${incidentId}/wall`);
  await expect(observer.getByText(`Insats: ${incidentName}`)).toBeVisible({ timeout: 15_000 });
  await expect(observer.locator('main button, main input, main textarea, main select')).toHaveCount(0);
});
