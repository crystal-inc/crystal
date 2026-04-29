/**
 * Probe: composite (typography/border/boxShadow) parts with rem/em/% values
 * must convert to px just like primitive dimension resolution does.
 */
import { describe, expect, it } from 'vitest';
import { resolveCompositeVariableValue } from '../../../src/variables/resolution';
import type { AnyVariableValue, BoxShadowPart, ResolvedTypographyValue, ResolvedBoxShadowValue, ResolvedBorderValue } from '../../../src/variables/types';

describe('typography parts with rem/em/%', () => {
  const value: AnyVariableValue = {
    type: 'typography',
    parts: {
      fontFamily: 'Inter',
      fontSize: '1rem',          // → 16
      fontWeight: '400',
      lineHeight: '1.5em',       // → 24
      letterSpacing: '50%',      // → 0.5 (or 50% if typography-specific)
    },
  };
  const result = resolveCompositeVariableValue(value, 'typography', new Map(), new Set()) as ResolvedTypographyValue;

  it('fontSize with rem multiplies by base', () => {
    expect(result.fontSize).toBe(16);
  });

  it('lineHeight with em multiplies by base', () => {
    expect(result.lineHeight).toBe(24);
  });
});

describe('border parts with rem', () => {
  const value: AnyVariableValue = {
    type: 'border',
    parts: { color: '#000000', width: '0.25rem', style: 'solid' },
  };
  const result = resolveCompositeVariableValue(value, 'border', new Map(), new Set()) as ResolvedBorderValue;

  it('width with rem multiplies by base', () => {
    expect(result.width).toBe(4);
  });
});

describe('boxShadow parts with rem', () => {
  const part: BoxShadowPart = {
    type: 'dropShadow',
    color: '#000000',
    x: '0',
    y: '0.5rem',
    blur: '1rem',
    spread: '0',
  };
  const value: AnyVariableValue = { type: 'boxShadow', parts: part };
  const result = resolveCompositeVariableValue(value, 'boxShadow', new Map(), new Set()) as ResolvedBoxShadowValue;

  it('y with rem multiplies by base', () => {
    expect(result.y).toBe(8);
  });

  it('blur with rem multiplies by base', () => {
    expect(result.blur).toBe(16);
  });
});
