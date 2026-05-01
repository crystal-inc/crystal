import { describe, it, expect } from 'vitest';
import {
  TYPOGRAPHY_PART_TYPES, BORDER_PART_TYPES, BOX_SHADOW_PART_TYPES,
} from '../../../src/variables/source/compositePartTypes';

describe('compositePartTypes', () => {
  it('typography fontSize → fontSize', () => {
    expect(TYPOGRAPHY_PART_TYPES.fontSize).toBe('fontSize');
  });

  it('border width → borderWidth, color → color', () => {
    expect(BORDER_PART_TYPES.width).toBe('borderWidth');
    expect(BORDER_PART_TYPES.color).toBe('color');
  });

  it('boxShadow x → dimension, color → color', () => {
    expect(BOX_SHADOW_PART_TYPES.x).toBe('dimension');
    expect(BOX_SHADOW_PART_TYPES.color).toBe('color');
  });
});
