import { describe, it, expect } from 'vitest';
import { getAutoFitPadding } from '../../../src/nodes/typeConfig/accessors';
import { createNode } from '../../../src/nodes/factory';

describe('getAutoFitPadding', () => {
  it('group hugs its content tight (0)', () => {
    const node = createNode('group', {});
    expect(getAutoFitPadding(node)).toBe(0);
  });

  it('componentSet-flagged frame insets its variants by 20', () => {
    const node = createNode('frame', {
      componentSet: { defaultVariantId: '' },
      component: { isComponent: true },
    });
    expect(getAutoFitPadding(node)).toBe(20);
  });

  it('a plain frame (no auto-fit component) reports the type default 0', () => {
    const node = createNode('frame', {});
    expect(getAutoFitPadding(node)).toBe(0);
  });
});
