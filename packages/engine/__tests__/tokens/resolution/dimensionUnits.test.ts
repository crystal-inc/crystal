import { describe, expect, it } from 'vitest';
import { resolveTokenValue as resolveTokenValueResult } from '../../../src/tokens/resolution';
import type { Token, TokenValue } from '../../../src/tokens/types';
import { DIMENSION_CASES, DIMENSION_FAMILY } from '../_dimensionCases';
import { resolvedValue } from './_resultTestUtils';

const resolveTokenValue = (
  ...args: Parameters<typeof resolveTokenValueResult>
) => resolvedValue(resolveTokenValueResult(...args));

describe('dimension source parsing and resolution', () => {
  it.each(DIMENSION_CASES)(
    'resolves sizing source $source to $expectedPx',
    ({ source, expectedPx }) => {
      expect(
        resolveTokenValue({ type: 'sizing', source }, 'sizing', new Map()),
      ).toBe(expectedPx);
    },
  );

  it.each(DIMENSION_FAMILY.filter((type) => type !== 'sizing'))(
    'routes %s tokens through dimension conversion',
    (type) => {
      expect(
        resolveTokenValue(
          { type, source: '1.5rem' } as TokenValue,
          type,
          new Map(),
        ),
      ).toBe(24);
    },
  );

  it.each([
    ['1.5rem', 24],
    ['50%', 0.5],
  ])('propagates %s through both reference spellings', (source, expected) => {
    const context = new Map<string, Token>([
      [
        'size',
        { name: 'size', type: 'sizing', value: { type: 'sizing', source } },
      ],
    ]);
    expect(
      resolveTokenValue(
        { type: 'sizing', source: '{size}' },
        'sizing',
        context,
      ),
    ).toBe(expected);
    expect(
      resolveTokenValue({ type: 'sizing', source: '$size' }, 'sizing', context),
    ).toBe(expected);
  });

  it('converts dimensions in an expression mixing dollar and braced references', () => {
    const context = new Map<string, Token>([
      [
        'size.base',
        {
          name: 'base',
          type: 'sizing',
          value: { type: 'sizing', source: '1rem' },
        },
      ],
      [
        'offset',
        {
          name: 'offset',
          type: 'sizing',
          value: { type: 'sizing', source: '4px' },
        },
      ],
    ]);
    expect(
      resolveTokenValue(
        { type: 'sizing', source: '$size.base * 2 + { offset }' },
        'sizing',
        context,
      ),
    ).toBe(36);
  });
});
