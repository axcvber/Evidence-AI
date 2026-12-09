import { test as setup, expect } from '@playwright/test';
import { SITE_ACCESS_CODE, SITE_ACCESS_STATE } from '../support/env.ts';

// Enters the site access code through the real access page once and saves the cookie; the
// chromium project starts every test from this state (playwright.config.ts).
setup('enter the site access code', async ({ page }) => {
  await page.goto('/login');
  await expect(page).toHaveURL(/\/access\?next=%2Flogin$/);
  await page.getByLabel('Access code').fill(SITE_ACCESS_CODE);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.context().storageState({ path: SITE_ACCESS_STATE });
});
