import { describe, expect, it } from 'vitest';
import {
  generateAccessCode,
  hashAccessCode,
  signSiteAccess,
  verifySiteAccess,
} from './site-access.js';

const SECRET = 'a-test-secret-that-is-long-enough-1234';
const ID = '0b5c3c2e-7f1a-4c55-9d1e-2a7b8c9d0e1f';
const OTHER_ID = '1c6d4d3f-8a2b-4d66-8e2f-3b8c9d0e1f2a';

describe('site access cookie', () => {
  it('verifies a cookie it signed', async () => {
    expect(await verifySiteAccess(await signSiteAccess(ID, SECRET), SECRET)).toBe(ID);
  });

  it('refuses a cookie signed with another secret', async () => {
    const cookie = await signSiteAccess(ID, `${SECRET}-other`);
    expect(await verifySiteAccess(cookie, SECRET)).toBeNull();
  });

  it("refuses another code's id with this signature", async () => {
    const signature = (await signSiteAccess(ID, SECRET)).split('.')[1];
    expect(await verifySiteAccess(`${OTHER_ID}.${signature ?? ''}`, SECRET)).toBeNull();
  });

  it('refuses a changed signature and malformed values', async () => {
    const cookie = await signSiteAccess(ID, SECRET);
    const flipped = `${cookie.slice(0, -1)}${cookie.endsWith('A') ? 'B' : 'A'}`;
    for (const value of [flipped, undefined, '', ID, `${ID}.`, 'not-a-uuid.abc', `.${cookie}`]) {
      expect(await verifySiteAccess(value, SECRET)).toBeNull();
    }
  });
});

describe('access codes', () => {
  it('are four groups of four unambiguous characters', () => {
    const code = generateAccessCode();
    expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){3}$/);
    expect(generateAccessCode()).not.toBe(code);
  });

  it('hash the same whatever the case and surrounding spaces', async () => {
    expect(await hashAccessCode(' abcd-efgh ')).toBe(await hashAccessCode('ABCD-EFGH'));
    expect(await hashAccessCode('ABCD-EFGH')).not.toBe(await hashAccessCode('ABCD-EFGJ'));
  });
});
