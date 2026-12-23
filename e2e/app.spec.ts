import { expect, test } from '@playwright/test';

// These run against the demo schedule (36 made-up stops). They check the journeys that matter most.

test('home loads with the brand and the three tabs', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'headway' })).toBeVisible();
  for (const tab of ['Nearby', 'Go', 'Lines']) await expect(page.getByRole('link', { name: tab })).toBeVisible();
});

test('typing a stop name shows it straight away', async ({ page }) => {
  await page.goto('/');
  await page.getByPlaceholder('Where to?').fill('nav');
  await expect(page.locator('.results')).toContainText('Navrangpura');
});

test('a trip between two stops gets a plan', async ({ page }) => {
  await page.goto('/#/go');
  const from = page.getByPlaceholder('From: place, address or stop');
  const to = page.getByPlaceholder('To: place, address or stop');
  await from.fill('Navrangpura');
  await page.locator('.picker li[role=option]').first().click();
  await to.fill('Maninagar');
  await page.locator('.picker li[role=option]').first().click();
  await page.getByRole('button', { name: /find|plan|go/i }).first().click();
  await expect(page).toHaveURL(/#\/trip/);
  await expect(page.locator('body')).toContainText(/min/);
});

test('the About page says what we collect', async ({ page }) => {
  await page.goto('/#/about');
  await expect(page.getByText('What we collect')).toBeVisible();
});

test('works offline after the first visit', async ({ page, context }) => {
  await page.goto('/');
  await page.waitForFunction(async () => (await navigator.serviceWorker.getRegistration())?.active != null, null, { timeout: 15_000 });
  await page.waitForTimeout(2000); // let the precache finish
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('.offnote')).toBeVisible();
  await page.getByPlaceholder('Where to?').fill('nav');
  await expect(page.locator('.results')).toContainText('Navrangpura');
});

test('tap a bus, pick where to get off, press Go', async ({ browser }) => {
  const ctx = await browser.newContext({ geolocation: { latitude: 23.0486, longitude: 72.5337 }, permissions: ['geolocation'] });
  const page = await ctx.newPage();
  const sent: string[] = [];
  // Never talk to the real database from a test.
  await page.route('**/api.open-meteo.com/**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
  await page.route('**/rest/v1/**', (route) => { if (route.request().method() === 'POST' && route.request().url().includes('/ride_reports')) sent.push(route.request().postData() ?? ''); return route.fulfill(route.request().url().includes('/rpc/') ? { status: 200, contentType: 'application/json', body: '[]' } : { status: 201, body: '' }); });
  // Pin the clock to 10:00 India time today, so the test does not depend on when CI happens to run.
  const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
  await page.clock.install({ time: new Date(process.env.E2E_NOW ?? `${today}T10:00:00+05:30`) });
  await page.goto('/');
  await page.locator('a.dep').first().click();
  await expect(page.getByText('You board here')).toBeVisible();
  await page.locator('.stoprow:not(.here) a').last().click();
  await expect(page.getByText('You get off here')).toBeVisible();
  await page.locator('a.btn.go').click();
  await expect(page.getByText('Get off at')).toBeVisible();
  await expect(page.getByText('not live').first()).toBeVisible();
  await page.clock.fastForward('03:00:00'); // however long the wait was, the bus has now left, so the question card appears
  await page.getByRole('button', { name: 'Packed' }).click();
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('Thank you')).toBeVisible();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toContain('"crowding":4');
  await ctx.close();
});
