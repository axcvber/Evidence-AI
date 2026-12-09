import { describe, expect, it } from 'vitest';
import { passageInput } from './passage-input.js';

describe('passageInput', () => {
  it('leads with the title, then the heading path, then the passage', () => {
    expect(
      passageInput({
        title: 'GitLab Mission',
        headingPath: ['Mission'],
        text: 'Unlock every team.',
      }),
    ).toBe('GitLab Mission > Mission\n\nUnlock every team.');
  });

  it('drops a first heading that repeats the title', () => {
    expect(
      passageInput({
        title: 'Leave policy',
        headingPath: ['Leave Policy', 'Carry over'],
        text: 'Five days.',
      }),
    ).toBe('Leave policy > Carry over\n\nFive days.');
  });

  it('keeps the title alone when the passage has no headings', () => {
    expect(passageInput({ title: 'Expenses', headingPath: [], text: 'Paid monthly.' })).toBe(
      'Expenses\n\nPaid monthly.',
    );
  });
});
