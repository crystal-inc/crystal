import { describe, expect, it } from 'vitest';
import {
  resolveCompositeTokenValue as resolveCompositeTokenValueResult,
  resolveTokenValue as resolveTokenValueResult,
} from '../../../src/tokens/resolution';
import { parseSource } from '../../../src/tokens/source/parseSource';
import { validateTokenValue } from '../../../src/tokens/validation';
import type { EffectPart, Token, TokenValue } from '../../../src/tokens/types';
import { DIMENSION_CASES, DIMENSION_FAMILY } from '../_dimensionCases';
import { resolvedValue } from './_resultTestUtils';

const resolveTokenValue = (...args: Parameters<typeof resolveTokenValueResult>) =>
  resolvedValue(resolveTokenValueResult(...args));

const resolveCompositeTokenValue = (
  ...args: Parameters<typeof resolveCompositeTokenValueResult>
) => resolvedValue(resolveCompositeTokenValueResult(...args));

// Different inputs expose fields being read from the wrong part. Rotating the
// matrix keeps every unit in both positions without resolving two composites.
const pairedCases = DIMENSION_CASES.map((primary, index) => ({
  primary,
  secondary: DIMENSION_CASES[(index + 2) % DIMENSION_CASES.length]!,
}));

describe('dimension source parsing and resolution', () => {
  it.each(DIMENSION_CASES)(
    'parses and resolves sizing source $source to $expectedPx',
    ({ source, expectedPx }) => {
      const value = { type: 'sizing', source } as const;
      expect(validateTokenValue('sizing', value).ok).toBe(true);
      expect(parseSource(source, 'sizing')).toMatchObject({
        kind: 'literal',
        value: { type: 'dimension' },
      });
      expect(resolveTokenValue(value, 'sizing', new Map())).toBe(expectedPx);
    },
  );

  it.each(DIMENSION_FAMILY.filter((type) => type !== 'sizing'))(
    'routes %s tokens through dimension conversion',
    (type) => {
      const context = new Map<string, Token>();
      expect(resolveTokenValue({ type, source: '1.5rem' } as TokenValue, type, context)).toBe(24);
      expect(resolveTokenValue({ type, source: '50%' } as TokenValue, type, context)).toBe(0.5);
    },
  );
});

describe('dimension reference resolution', () => {
  it.each(DIMENSION_CASES)(
    'propagates $source through both reference spellings',
    ({ source, expectedPx }) => {
      const context = new Map<string, Token>([
        ['size', { name: 'size', type: 'sizing', value: { type: 'sizing', source } }],
      ]);
      expect(resolveTokenValue({ type: 'sizing', source: '{size}' }, 'sizing', context)).toBe(expectedPx);
      expect(resolveTokenValue({ type: 'sizing', source: '$size' }, 'sizing', context)).toBe(expectedPx);
    },
  );

  it('uses the converted value of a referenced dimension in an expression', () => {
    const context = new Map<string, Token>([
      ['base', { name: 'base', type: 'sizing', value: { type: 'sizing', source: '1rem' } }],
    ]);
    expect(resolveTokenValue({ type: 'sizing', source: '{base} * 2' }, 'sizing', context)).toBe(32);
  });
});

describe('composite dimension resolution', () => {
  it.each(pairedCases)(
    'converts typography font size $primary.source and line height $secondary.source',
    ({ primary, secondary }) => {
      const value: TokenValue = {
        type: 'typography',
        parts: {
          fontFamily: 'Inter',
          fontSize: primary.source,
          fontWeight: '400',
          lineHeight: secondary.source,
          letterSpacing: '0',
        },
      };
      expect(resolveCompositeTokenValue(value, 'typography', new Map(), new Set())).toMatchObject({
        fontSize: primary.expectedPx,
        lineHeight: secondary.expectedPx,
      });
    },
  );

  it.each(DIMENSION_CASES)(
    'converts stroke width $source to $expectedPx',
    ({ source, expectedPx }) => {
      const value: TokenValue = {
        type: 'stroke',
        parts: { color: '#000', width: source, style: 'solid' },
      };
      expect(resolveCompositeTokenValue(value, 'stroke', new Map(), new Set())).toMatchObject({
        width: expectedPx,
      });
    },
  );

  it.each(pairedCases)(
    'converts shadow horizontal offset $primary.source and blur $secondary.source',
    ({ primary, secondary }) => {
      const parts: EffectPart = {
        type: 'dropShadow',
        color: '#000000',
        x: primary.source,
        y: '0',
        radius: secondary.source,
        spread: '0',
      };
      expect(resolveCompositeTokenValue({ type: 'effect', parts }, 'effect', new Map(), new Set())).toMatchObject({
        x: primary.expectedPx,
        radius: secondary.expectedPx,
      });
    },
  );
});
