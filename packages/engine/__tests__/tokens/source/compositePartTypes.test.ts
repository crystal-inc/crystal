import { describe, it, expect } from 'vitest';
import {
  TYPOGRAPHY_PART_TYPES, STROKE_PART_TYPES, BOX_SHADOW_PART_TYPES,
} from '../../../src/tokens/source/compositePartTypes';

describe('compositePartTypes', () => {
  it('typography fontSize → fontSize', () => {
    expect(TYPOGRAPHY_PART_TYPES.fontSize).toBe('fontSize');
  });

  it('border width → strokeWidth, color → color', () => {
    expect(STROKE_PART_TYPES.width).toBe('strokeWidth');
    expect(STROKE_PART_TYPES.color).toBe('color');
  });

  it('shadow x → dimension, color → color', () => {
    expect(BOX_SHADOW_PART_TYPES.x).toBe('dimension');
    expect(BOX_SHADOW_PART_TYPES.color).toBe('color');
  });
});
