import { expect, test } from '../support/test.ts';
import { signIn } from '../support/accounts.ts';
import { SEED_PASSWORD } from '../support/env.ts';

// The landing page (PHASES 5.8) is public: outside the site access gate, and it calls no API.

test.describe('without an access code', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('shows the whole landing page, and "Sign in" leads to the gate', async ({ page }) => {
    const apiCalls: string[] = [];
    page.on('request', (request) => {
      if (new URL(request.url()).pathname.startsWith('/api/')) apiCalls.push(request.url());
    });

    const response = await page.goto('/');
    expect(response?.status()).toBe(200);
    await expect(page).toHaveURL(/\/$/);
    await expect(
      page.getByRole('heading', { level: 1, name: /verifiable citations/ }),
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Measured, not promised' })).toBeVisible();
    await expect(page.getByRole('img', { name: 'Evidence AI architecture' })).toBeVisible();
    expect(apiCalls).toEqual([]);

    await page.getByRole('banner').getByRole('link', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/access\?next=%2Flogin$/);
  });
});

test('a signed-in visitor gets "Open the app", which opens their workspace', async ({ page }) => {
  await signIn(page, 'viewer@acme.test', SEED_PASSWORD);
  await page.goto('/');
  await page.getByRole('banner').getByRole('link', { name: 'Open the app' }).click();
  await expect(page).toHaveURL(/\/w\/acme-dev\/ask$/);
});
