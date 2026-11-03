/**
 * Composite parts (typography fontSize/lineHeight, border width, shadow
 * x/y/blur) flow through `resolvePartAsNumber` — must apply the same unit
 * conversion as primitive resolution. Sources from the shared
 * `_dimensionCases` matrix so every unit shape is exercised.
 */
import { describe, expect, it } from 'vitest';
import { resolveCompositeTokenValue as resolveCompositeTokenValueResult } from '../../../src/tokens/resolution';
import type {
  TokenValue,
  EffectPart,
  ResolvedTypographyValue,
  ResolvedEffectValue,
  ResolvedStrokeValue,
} from '../../../src/tokens/types';
import { DIMENSION_CASES } from '../_dimensionCases';
import { resolvedValue } from './_resultTestUtils';

const resolveCompositeTokenValue = (
  ...args: Parameters<typeof resolveCompositeTokenValueResult>
) => resolvedValue(resolveCompositeTokenValueResult(...args));

describe('typography parts apply unit conversion', () => {
  for (const { source, expectedPx } of DIMENSION_CASES) {
    it(`fontSize "${source}" resolves to ${expectedPx}`, () => {
      const value: TokenValue = {
        type: 'typography',
        parts: {
          fontFamily: 'Inter',
          fontSize: source,
          fontWeight: '400',
          lineHeight: '24',
          letterSpacing: '0',
        },
      };
      const result = resolveCompositeTokenValue(
        value,
        'typography',
        new Map(),
        new Set(),
      ) as ResolvedTypographyValue | undefined;
      expect(result?.fontSize).toBe(expectedPx);
    });

    it(`lineHeight "${source}" resolves to ${expectedPx}`, () => {
      const value: TokenValue = {
        type: 'typography',
        parts: {
          fontFamily: 'Inter',
          fontSize: '16',
          fontWeight: '400',
          lineHeight: source,
          letterSpacing: '0',
        },
      };
      const result = resolveCompositeTokenValue(
        value,
        'typography',
        new Map(),
        new Set(),
      ) as ResolvedTypographyValue | undefined;
      expect(result?.lineHeight).toBe(expectedPx);
    });
  }
});
describe('border width applies unit conversion', () => {
  for (const { source, expectedPx } of DIMENSION_CASES) {
    it(`width "${source}" resolves to ${expectedPx}`, () => {
      const value: TokenValue = {
        type: 'stroke',
        parts: { color: '#000', width: source, style: 'solid' },
      };
      const result = resolveCompositeTokenValue(
        value,
        'stroke',
        new Map(),
        new Set(),
      ) as ResolvedStrokeValue | undefined;
      expect(result?.width).toBe(expectedPx);
    });
  }
});

describe('shadow parts apply unit conversion', () => {
  for (const { source, expectedPx } of DIMENSION_CASES) {
    it(`x "${source}" resolves to ${expectedPx}`, () => {
      const part: EffectPart = {
        type: 'dropShadow',
        color: '#000000',
        x: source,
        y: '0',
        radius: '0',
        spread: '0',
      };
      const result = resolveCompositeTokenValue(
        { type: 'effect', parts: part } as TokenValue,
        'effect',
        new Map(),
        new Set(),
      ) as ResolvedEffectValue | undefined;
      expect(result).toMatchObject({ x: expectedPx });
    });

    it(`blur "${source}" resolves to ${expectedPx}`, () => {
      const part: EffectPart = {
        type: 'dropShadow',
        color: '#000000',
        x: '0',
        y: '0',
        radius: source,
        spread: '0',
      };
      const result = resolveCompositeTokenValue(
        { type: 'effect', parts: part } as TokenValue,
        'effect',
        new Map(),
        new Set(),
      ) as ResolvedEffectValue | undefined;
      expect(result?.radius).toBe(expectedPx);
    });
  }
});
