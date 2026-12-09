import { expect, test } from '../support/test.ts';
import { signIn } from '../support/accounts.ts';
import { SEED_PASSWORD } from '../support/env.ts';

// Sign-in, sign-up and forgot-password are for signed-out visitors only (redirectIfSignedIn).

test('signed-in users are sent on from the sign-in pages', async ({ page }) => {
  await signIn(page, 'viewer@acme.test', SEED_PASSWORD);

  for (const path of ['/login', '/signup', '/forgot-password', '/login?next=/login']) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/w\/acme-dev\/ask$/);
  }

  await page.goto('/signup?next=/account/profile');
  await expect(page).toHaveURL(/\/account\/profile$/);

  // The emailed reset link must keep working in a browser that is still signed in.
  await page.goto('/reset-password?error=INVALID_TOKEN');
  await expect(page).toHaveURL(/\/reset-password/);
});

test('a dead session cookie still gets the sign-in page', async ({ page, context, baseURL }) => {
  // The cookie exists but matches no session (revoked, expired or forged).
  await context.addCookies([
    { name: 'evidence.session_token', value: 'revoked.token', url: baseURL ?? '' },
  ]);
  await page.goto('/login');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
});
