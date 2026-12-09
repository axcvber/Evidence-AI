import { expect, test } from '../support/test.ts';
import { SITE_ACCESS_CODE } from '../support/env.ts';

// The site access gate (PHASES 5.1), from a browser that has never entered a code.
test.use({ storageState: { cookies: [], origins: [] } });

test('every page asks for the access code first, then returns to it', async ({ page }) => {
  await page.goto('/w/acme-dev/ask');
  await expect(page).toHaveURL(/\/access\?next=%2Fw%2Facme-dev%2Fask$/);

  await page.getByLabel('Access code').fill('WRONG-CODE-0000');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByText("That access code isn't valid")).toBeVisible();

  await page.getByLabel('Access code').fill(SITE_ACCESS_CODE);
  await page.getByRole('button', { name: 'Continue' }).click();
  // Past the gate, the page itself still needs a session.
  await expect(page).toHaveURL(/\/login\?next=%2Fw%2Facme-dev%2Fask$/);
});

test('the API refuses requests without the access cookie', async ({ page }) => {
  const res = await page.request.get('/api/eval-runs');
  expect(res.status()).toBe(403);
  expect(((await res.json()) as { code: string }).code).toBe('SITE_ACCESS_REQUIRED');
  expect((await page.request.get('/api/auth/get-session')).status()).toBe(403);
});
