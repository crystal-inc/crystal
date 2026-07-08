import { describe, it, expect } from 'vitest';
import { nodeTransformAttr } from '../../src/svg-export/svgTransform';
import { DEFAULT_TRANSFORM } from '../../src/nodes/defaults';

describe('nodeTransformAttr', () => {
  it('returns null for the identity transform', () => {
    expect(nodeTransformAttr({ ...DEFAULT_TRANSFORM, x: 0, y: 0, rotation: 0 })).toBeNull();
  });

  it('emits translate for a positioned node', () => {
    const t = { ...DEFAULT_TRANSFORM, x: 12, y: 34, width: 100, height: 50, rotation: 0 };
    expect(nodeTransformAttr(t)).toBe('translate(12 34)');
  });

  it('emits translate + rotate about the node center for a rotated node', () => {
    const t = { ...DEFAULT_TRANSFORM, x: 10, y: 20, width: 80, height: 40, rotation: 30 };
    const attr = nodeTransformAttr(t);
    expect(attr).toContain('translate(10 20)');
    // rotate around center (40, 20)
    expect(attr).toContain('rotate(30 40 20)');
  });

  it('appends a horizontal flip after position/rotation', () => {
    const t = { ...DEFAULT_TRANSFORM, x: 0, y: 0, width: 60, height: 30, rotation: 0, flipHorizontal: true };
    expect(nodeTransformAttr(t)).toBe('translate(60 0) scale(-1 1)');
  });
});
