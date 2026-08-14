import { describe, it, expect } from 'vitest';
import { getAutoFitPadding } from '../../../src/nodes/typeConfig/accessors';
import { createTestNode } from '../../../src/testing';

describe('getAutoFitPadding', () => {
  it('group hugs its content tight (0)', () => {
    const node = createTestNode('group');
    expect(getAutoFitPadding(node)).toBe(0);
  });

  it('componentSet-flagged frame insets its variants by 20', () => {
    const node = createTestNode('frame', {
      componentSet: { defaultVariantId: '', variantAxes: [] },
      componentVariant: { coordinates: {} },
    });
    expect(getAutoFitPadding(node)).toBe(20);
  });

  it('a plain frame (no auto-fit component) reports the type default 0', () => {
    const node = createTestNode('frame');
    expect(getAutoFitPadding(node)).toBe(0);
  });
});
