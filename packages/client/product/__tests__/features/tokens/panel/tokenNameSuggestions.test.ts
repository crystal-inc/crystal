import { describe, expect, it } from 'vitest';
import { tokenNameSuggestions } from '@/features/tokens/panel/domain/tokenNameSuggestions';

const PATHS = [
  'brand.primary',
  'brand.secondary',
  'brand.text.muted',
  'color.bg',
  'ink',
];

describe('tokenNameSuggestions', () => {
  it('lists the groups and roots at the top level', () => {
    expect(tokenNameSuggestions('', PATHS)).toEqual([
      'brand.',
      'color.',
      'ink',
    ]);
  });
  it('lists siblings and sub-groups after a dot', () => {
    expect(tokenNameSuggestions('brand.', PATHS)).toEqual([
      'brand.primary',
      'brand.secondary',
      'brand.text.',
    ]);
  });
  it('narrows by the partial segment, case-insensitively', () => {
    expect(tokenNameSuggestions('brand.S', PATHS)).toEqual(['brand.secondary']);
  });
  it('never suggests exactly what was typed', () => {
    expect(tokenNameSuggestions('ink', PATHS)).toEqual([]);
  });
  it('caps the list', () => {
    const many = Array.from({ length: 50 }, (_, i) => `g.t${i}`);
    expect(tokenNameSuggestions('g.', many, 20)).toHaveLength(20);
  });
});
