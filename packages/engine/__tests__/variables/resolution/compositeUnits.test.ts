/**
 * Composite parts (typography fontSize/lineHeight, border width, boxShadow
 * x/y/blur) flow through `resolvePartAsNumber` — must apply the same unit
 * conversion as primitive resolution. Sources from the shared
 * `_dimensionCases` matrix so every unit shape is exercised.
 */
import { describe, expect, it } from 'vitest';
import { resolveCompositeVariableValue as resolveCompositeVariableValueResult } from '../../../src/variables/resolution';
import type {
  AnyVariableValue,
  BoxShadowPart,
  ResolvedTypographyValue,
  ResolvedBoxShadowValue,
  ResolvedBorderValue,
} from '../../../src/variables/types';
import { DIMENSION_CASES } from '../_dimensionCases';
import { resolvedValue } from './_resultTestUtils';

const resolveCompositeVariableValue = (
  ...args: Parameters<typeof resolveCompositeVariableValueResult>
) => resolvedValue(resolveCompositeVariableValueResult(...args));

describe('typography parts apply unit conversion', () => {
  for (const { source, expectedPx } of DIMENSION_CASES) {
    it(`fontSize "${source}" resolves to ${expectedPx}`, () => {
      const value: AnyVariableValue = {
        type: 'typography',
        parts: {
          fontFamily: 'Inter',
          fontSize: source,
          fontWeight: '400',
          lineHeight: '24',
          letterSpacing: '0',
        },
      };
      const result = resolveCompositeVariableValue(
        value, 'typography', new Map(), new Set(),
      ) as ResolvedTypographyValue | undefined;
      expect(result?.fontSize).toBe(expectedPx);
    });

    it(`lineHeight "${source}" resolves to ${expectedPx}`, () => {
      const value: AnyVariableValue = {
        type: 'typography',
        parts: {
          fontFamily: 'Inter',
          fontSize: '16',
          fontWeight: '400',
          lineHeight: source,
          letterSpacing: '0',
        },
      };
      const result = resolveCompositeVariableValue(
        value, 'typography', new Map(), new Set(),
      ) as ResolvedTypographyValue | undefined;
      expect(result?.lineHeight).toBe(expectedPx);
    });
  }
});
describe('border width applies unit conversion', () => {
  for (const { source, expectedPx } of DIMENSION_CASES) {
    it(`width "${source}" resolves to ${expectedPx}`, () => {
      const value: AnyVariableValue = {
        type: 'border',
        parts: { color: '#000', width: source, style: 'solid' },
      };
      const result = resolveCompositeVariableValue(
        value, 'border', new Map(), new Set(),
      ) as ResolvedBorderValue | undefined;
      expect(result?.width).toBe(expectedPx);
    });
  }
});

describe('boxShadow parts apply unit conversion', () => {
  for (const { source, expectedPx } of DIMENSION_CASES) {
    it(`x "${source}" resolves to ${expectedPx}`, () => {
      const part: BoxShadowPart = {
        type: 'dropShadow',
        color: '#000000',
        x: source,
        y: '0',
        blur: '0',
        spread: '0',
      };
      const result = resolveCompositeVariableValue(
        { type: 'boxShadow', parts: part } as AnyVariableValue,
        'boxShadow', new Map(), new Set(),
      ) as ResolvedBoxShadowValue | undefined;
      expect(result?.x).toBe(expectedPx);
    });

    it(`blur "${source}" resolves to ${expectedPx}`, () => {
      const part: BoxShadowPart = {
        type: 'dropShadow',
        color: '#000000',
        x: '0',
        y: '0',
        blur: source,
        spread: '0',
      };
      const result = resolveCompositeVariableValue(
        { type: 'boxShadow', parts: part } as AnyVariableValue,
        'boxShadow', new Map(), new Set(),
      ) as ResolvedBoxShadowValue | undefined;
      expect(result?.blur).toBe(expectedPx);
    });
  }
});
