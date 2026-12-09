import { test as base, expect } from '@playwright/test';

// Every spec imports `test` and `expect` from here. Each test fails if the browser reports a
// Content-Security-Policy violation in its context (PHASES 5.2), so a page or library that
// needs something the policy forbids shows up as a failing test, not a silently broken page.

/** Chromium's console text for a blocked script, style, connection, image or frame. */
const CSP_VIOLATION = /Content Security Policy/i;

export const test = base.extend<{ cspViolations: string[] }>({
  cspViolations: [
    async ({ context }, use) => {
      const violations: string[] = [];
      context.on('console', (message) => {
        if (CSP_VIOLATION.test(message.text())) violations.push(message.text());
      });
      await use(violations);
      expect(violations, 'Content-Security-Policy violations').toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
export type { Page } from '@playwright/test';
