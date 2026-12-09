import { expect, test } from '../support/test.ts';

// The web app's security headers (PHASES 5.2). Every other spec runs under the same policy, and
// support/test.ts fails any test whose pages report a Content-Security-Policy violation.

const nonceOf = (csp: string | undefined) => /'nonce-([^']+)'/.exec(csp ?? '')?.[1];

test('pages carry a nonce-based Content-Security-Policy and the other headers', async ({
  page,
}) => {
  const first = await page.goto('/login');
  const headers = first?.headers() ?? {};
  const csp = headers['content-security-policy'];
  expect(csp).toContain("script-src 'self' 'nonce-");
  expect(csp).toContain("'strict-dynamic'");
  // Scripts run only with the nonce; inline styles are allowed (style attributes in the markup).
  const scriptSrc = /script-src ([^;]*)/.exec(csp ?? '')?.[1];
  expect(scriptSrc).not.toMatch(/unsafe-inline|unsafe-eval/);
  expect(csp).toContain("frame-ancestors 'none'");
  expect(csp).toMatch(/connect-src 'self' https?:\/\/\S+/);
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['x-frame-options']).toBe('DENY');
  expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
  expect(headers['x-powered-by']).toBeUndefined();

  const second = await page.reload();
  const again = nonceOf(second?.headers()['content-security-policy']);
  expect(again).toBeTruthy();
  expect(again).not.toBe(nonceOf(csp));

  // The page still works under the policy: React hydrated and handles the form.
  await page.getByLabel('Email').fill('nobody@example.test');
  await expect(page.getByLabel('Email')).toHaveValue('nobody@example.test');
});

test('injected markup cannot run script, and the violation is caught', async ({
  page,
  cspViolations,
}) => {
  await page.goto('/login');
  await page.evaluate(() => {
    const div = document.createElement('div');
    div.innerHTML = '<img src="/x.png" onerror="window.injected = true">';
    document.body.append(div);
  });
  await expect.poll(() => cspViolations.length).toBeGreaterThan(0);
  expect(await page.evaluate(() => (window as { injected?: boolean }).injected)).toBeUndefined();
  // The fixture would fail this test for the violation it just proved it catches.
  cspViolations.length = 0;
});
