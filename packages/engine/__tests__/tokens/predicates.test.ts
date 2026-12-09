import { expect, it } from 'vitest';
import { hasSource, hasParts } from '../../src/tokens/predicates';

it('distinguishes scalar sources and whole composite references from parts', () => {
  expect(hasSource({ type: 'dimension', source: '16px' })).toBe(true);
  expect(hasSource({ type: 'typography', source: '{type.body}' })).toBe(true);
  expect(
    hasSource({
      type: 'typography',
      parts: { fontFamily: 'Inter', fontSize: '16px' },
    }),
  ).toBe(false);
});

it('finds parts only on a decomposed composite', () => {
  expect(
    hasParts({
      type: 'stroke',
      parts: { color: '#000', width: '1px', style: 'solid' },
    }),
  ).toBe(true);
  expect(hasParts({ type: 'stroke', source: '{borders.thin}' })).toBe(false);
  expect(hasParts({ type: 'color', source: '#ff0000' })).toBe(false);
});
