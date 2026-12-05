import { describe, expect, it } from 'vitest';
import { humanizeKey } from '@/shared/utils/humanizeKey';

/**
 * One derivation, two callers: a composite Token field's label and an instance
 * override row's label. They used to be two copies of this regex, which is how
 * "derived rather than mapped, so nothing has to be kept in step" quietly
 * stopped being true.
 */
describe('humanizeKey', () => {
  it('derives labels for plain, camel-case, and separated keys', () => {
    const labels = [
      ['fontFamily', 'Font family'],
      ['blendMode', 'Blend mode'],
      ['x', 'X'],
      ['paragraphIndent', 'Paragraph indent'],
      ['corner-radius', 'Corner radius'],
      ['corner_radius', 'Corner radius'],
      ['color', 'Color'],
    ] as const;

    for (const [key, label] of labels) {
      expect.soft(humanizeKey(key), key).toBe(label);
    }
  });

  it('splits a digit from the word that follows it', () => {
    expect(humanizeKey('level2Heading')).toBe('Level2 heading');
  });

  it('returns the fallback for a key with nothing in it', () => {
    expect(humanizeKey('')).toBe('');
    expect(humanizeKey('', 'Property')).toBe('Property');
    expect(humanizeKey('---', 'Property')).toBe('Property');
  });
});
