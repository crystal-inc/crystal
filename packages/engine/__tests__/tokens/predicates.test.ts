import { describe, expect, it } from 'vitest';
import { hasSource, hasParts } from '../../src/tokens/predicates';
import type { TokenValue } from '../../src/tokens/types';

describe('hasSource', () => {
  it('is true for a primitive value', () => {
    const v: TokenValue = { type: 'dimension', source: '16px' };
    expect(hasSource(v)).toBe(true);
  });

  it('is true for a composite expressed as whole-reference', () => {
    const v: TokenValue = { type: 'typography', source: '{type.body}' };
    expect(hasSource(v)).toBe(true);
  });

  it('is false for a composite expressed as parts', () => {
    const v: TokenValue = {
      type: 'typography',
      parts: { fontFamily: 'Inter', fontSize: '16px' },
    };
    expect(hasSource(v)).toBe(false);
  });
});

describe('hasParts', () => {
  it('is true for a composite expressed as parts', () => {
    const v: TokenValue = {
      type: 'stroke',
      parts: { color: '#000', width: '1px', style: 'solid' },
    };
    expect(hasParts(v)).toBe(true);
  });

  it('is false for a composite expressed as source', () => {
    const v: TokenValue = { type: 'stroke', source: '{borders.thin}' };
    expect(hasParts(v)).toBe(false);
  });

  it('is false for a primitive', () => {
    const v: TokenValue = { type: 'color', source: '#ff0000' };
    expect(hasParts(v)).toBe(false);
  });
});
