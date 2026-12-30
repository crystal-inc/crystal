import { describe, expect, it } from 'vitest';
import type { CrystalDocument, CrystalToken } from '@repo/crystal-format';
import { tokenValues } from '../src/designTokens';

const token = (path: string, type: string, value: object) =>
  ({ path, type, value }) as unknown as CrystalToken;

const doc = {
  tokenSets: [
    {
      id: 'core',
      name: 'Core',
      tokens: [
        token('blue', 'color', { source: '#1238' }),
        token('accent', 'color', { source: '{blue}' }),
        token('link', 'color', { source: ' {accent} ' }),
        token('wide', 'color', { source: 'oklch(0.7 0.1 200)' }),
        token('mixed', 'color', { source: 'color-mix(in oklab, red, blue)' }),
        token('dim', 'color', {
          source: '#112233',
          modifier: { type: 'alpha', value: '0.5' },
        }),
        token('faded', 'color', { source: '{dim}' }),
        token('base', 'dimension', { source: '8' }),
        token('gap', 'dimension', { source: '{base}' }),
        token('double', 'dimension', { source: '{base} * 2' }),
        token('rem', 'dimension', { source: '1.25rem' }),
        token('missing', 'dimension', { source: '{nowhere}' }),
        token('a', 'dimension', { source: '{b}' }),
        token('b', 'dimension', { source: '{a}' }),
      ],
    },
  ],
} as unknown as Pick<CrystalDocument, 'tokenSets'>;

describe('tokenValues', () => {
  const values = tokenValues(doc);

  it.each([
    ['blue', '#11223388'],
    ['accent', '#11223388'],
    ['link', '#11223388'],
    ['wide', '#40b1b7'],
    ['base', '8px'],
    ['gap', '8px'],
  ])('reads %s as %s, following references', (path, value) => {
    expect(values.get(path)).toMatchObject({ value, plain: true });
  });

  // a constant cannot hold these, so they never pass for a value
  it.each(['mixed', 'dim', 'faded', 'double', 'rem', 'missing', 'a'])(
    'does not answer a value for %s',
    (path) => {
      expect(values.get(path)?.plain).toBe(false);
    },
  );
});
