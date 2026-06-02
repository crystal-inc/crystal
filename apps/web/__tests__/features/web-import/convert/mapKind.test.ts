import { describe, expect, it } from 'vitest';
import { mapKind } from '@/features/web-import/convert/mapKind';

describe('mapKind', () => {
  it('maps frame to frame', () => {
    expect(mapKind('frame')).toBe('frame');
  });

  it('maps rect to rect', () => {
    expect(mapKind('rect')).toBe('rect');
  });

  it('maps ellipse to ellipse', () => {
    expect(mapKind('ellipse')).toBe('ellipse');
  });

  it('maps text to text', () => {
    expect(mapKind('text')).toBe('text');
  });

  it('maps image to image', () => {
    expect(mapKind('image')).toBe('image');
  });

  it('maps svg to path', () => {
    expect(mapKind('svg')).toBe('path');
  });
});
