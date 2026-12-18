import { describe, expect, it } from 'vitest';
import { demoRequestHref } from './demo-request';

describe('demoRequestHref', () => {
  it('builds a mailto link with an encoded subject and body', () => {
    const href = demoRequestHref('demos@example.test');
    expect(
      href.startsWith('mailto:demos@example.test?subject=Evidence%20AI%20demo%20request&body='),
    ).toBe(true);
    const body = new URL(href).searchParams.get('body');
    expect(body).toContain('I would like to try Evidence AI.');
    expect(body).toContain('\nName:\n');
  });
});
