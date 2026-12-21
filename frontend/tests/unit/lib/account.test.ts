import { describe, expect, it } from 'vitest';
import { parsePhoneNumber } from '../../../src/lib/account';

describe('parsePhoneNumber', () => {
  it.each([
    ['06 12 34 56 78', '+33612345678'],
    ['06.12.34.56.78', '+33612345678'],
    ['+33 6 12 34 56 78', '+33612345678'],
    ['0033612345678', '+33612345678'],
    ['+33 (0)6 12 34 56 78', '+33612345678'],
    ['0033 06 12 34 56 78', '+33612345678'],
    ['+41 (22) 123-45-67', '+41221234567'],
    ['+41 (0)22 123 45 67', '+41221234567'],
    ['0044 (0)20 7946 0958', '+442079460958'],
  ])('turns %s into %s', (input, expected) => {
    expect(parsePhoneNumber(input)).toBe(expected);
  });

  it.each(['', '   '])('reads "%s" as no number', (input) => {
    expect(parsePhoneNumber(input)).toBeNull();
  });

  it.each(['061234', 'abc', '612345678', '+0612345678', '+1234567890123456', '+33', '+33 6 12 34 56 7', '+33 6 12 34 56 78 9', '+41'])('refuses %s', (input) => {
    expect(parsePhoneNumber(input)).toBeUndefined();
  });
});
