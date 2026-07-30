import { describe, it, expect } from 'vitest';
import { nodeTransformAttr } from '../../src/svg-export/svgTransform';

const EXPLICIT_TRANSFORM = {
  x: 0,
  y: 0,
  width: 100,
  height: 100,
  rotation: 0,
};

describe('nodeTransformAttr', () => {
  it('returns null for the identity transform', () => {
    expect(nodeTransformAttr(EXPLICIT_TRANSFORM)).toBeNull();
  });

  it('emits translate for a positioned node', () => {
    const t = { ...EXPLICIT_TRANSFORM, x: 12, y: 34, height: 50 };
    expect(nodeTransformAttr(t)).toBe('translate(12 34)');
  });

  it('emits translate + rotate about the node center for a rotated node', () => {
    const t = { ...EXPLICIT_TRANSFORM, x: 10, y: 20, width: 80, height: 40, rotation: 30 };
    const attr = nodeTransformAttr(t);
    expect(attr).toContain('translate(10 20)');
    // rotate around center (40, 20)
    expect(attr).toContain('rotate(30 40 20)');
  });

  it('appends a horizontal flip after position/rotation', () => {
    const t = { ...EXPLICIT_TRANSFORM, width: 60, height: 30, flipHorizontal: true };
    expect(nodeTransformAttr(t)).toBe('translate(60 0) scale(-1 1)');
  });
});
