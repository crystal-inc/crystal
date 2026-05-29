import { describe, expect, it } from 'vitest';
import { convertTransform } from '@/features/web-import/convert/convertTransform';

describe('convertTransform', () => {
  it('maps a layer rect to a parent-relative engine transform with no rotation', () => {
    const result = convertTransform({ x: 16, y: 80, width: 200, height: 150 });
    expect(result).toEqual({ x: 16, y: 80, width: 200, height: 150, rotation: 0 });
  });

  it('passes through a zero-origin rect', () => {
    const result = convertTransform({ x: 0, y: 0, width: 400, height: 300 });
    expect(result).toEqual({ x: 0, y: 0, width: 400, height: 300, rotation: 0 });
  });
});
