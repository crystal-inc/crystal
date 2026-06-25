import { describe, it, expect } from 'vitest';
import { GENERAL_TYPE_CHILDREN, isGeneralAncestorOf } from '../../src/variables/typeHierarchy';
import { DIMENSION_SUBTYPES } from '../../src/variables/helpers';

describe('isGeneralAncestorOf', () => {
  it('number is an ancestor of every dimension subtype and opacity', () => {
    for (const child of [...DIMENSION_SUBTYPES, 'opacity']) {
      expect(isGeneralAncestorOf('number', child)).toBe(true);
    }
  });

  it('number is NOT an ancestor of non-numeric types', () => {
    expect(isGeneralAncestorOf('number', 'color')).toBe(false);
    expect(isGeneralAncestorOf('number', 'boolean')).toBe(false);
    expect(isGeneralAncestorOf('number', 'string')).toBe(false);
  });

  it('specific dimension subtypes are not ancestors of each other', () => {
    expect(isGeneralAncestorOf('sizing', 'spacing')).toBe(false);
    expect(isGeneralAncestorOf('spacing', 'sizing')).toBe(false);
  });

  it('a type is not its own ancestor', () => {
    expect(isGeneralAncestorOf('number', 'number')).toBe(false);
  });
});

describe('GENERAL_TYPE_CHILDREN', () => {
  it('number includes opacity', () => {
    expect(GENERAL_TYPE_CHILDREN.number?.has('opacity')).toBe(true);
  });
});
