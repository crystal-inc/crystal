import { describe, expect, it } from 'vitest';
import { hasSource, hasParts, isMultiShadow } from '../../src/variables/predicates';
import type { AnyVariableValue, BoxShadowPart } from '../../src/variables/types';

describe('hasSource', () => {
  it('is true for a primitive value', () => {
    const v: AnyVariableValue = { type: 'dimension', source: '16px' };
    expect(hasSource(v)).toBe(true);
  });

  it('is true for a composite expressed as whole-reference', () => {
    const v: AnyVariableValue = { type: 'typography', source: '{type.body}' };
    expect(hasSource(v)).toBe(true);
  });

  it('is false for a composite expressed as parts', () => {
    const v: AnyVariableValue = {
      type: 'typography',
      parts: { fontFamily: 'Inter', fontSize: '16px' },
    };
    expect(hasSource(v)).toBe(false);
  });
});

describe('hasParts', () => {
  it('is true for a composite expressed as parts', () => {
    const v: AnyVariableValue = {
      type: 'border',
      parts: { color: '#000', width: '1px', style: 'solid' },
    };
    expect(hasParts(v)).toBe(true);
  });

  it('is false for a composite expressed as source', () => {
    const v: AnyVariableValue = { type: 'border', source: '{borders.thin}' };
    expect(hasParts(v)).toBe(false);
  });

  it('is false for a primitive', () => {
    const v: AnyVariableValue = { type: 'color', source: '#ff0000' };
    expect(hasParts(v)).toBe(false);
  });
});

describe('isMultiShadow', () => {
  const single: BoxShadowPart = {
    type: 'dropShadow',
    color: '#000',
    x: '0',
    y: '2px',
    blur: '4px',
    spread: '0',
  };

  it('is true for an array', () => {
    expect(isMultiShadow([single, single])).toBe(true);
  });

  it('is false for a single part', () => {
    expect(isMultiShadow(single)).toBe(false);
  });
});
