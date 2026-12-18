import { describe, expect, it } from 'vitest';
import { validTimeZone } from './time-zone';

describe('validTimeZone', () => {
  it('keeps a real zone and refuses anything else', () => {
    expect(validTimeZone('Europe/Kyiv')).toBe('Europe/Kyiv');
    expect(validTimeZone('UTC')).toBe('UTC');
    expect(validTimeZone('Not/AZone')).toBeNull();
    expect(validTimeZone(undefined)).toBeNull();
  });
});
