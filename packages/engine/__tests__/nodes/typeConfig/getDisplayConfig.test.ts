import { describe, it, expect } from 'vitest';
import { getDisplayConfig } from '../../../src/nodes/typeConfig/accessors';
import { createNode } from '../../../src/nodes/factory';

describe('getDisplayConfig', () => {
  it('frame defaults to 11px container label', () => {
    const node = createNode('frame', {});
    expect(getDisplayConfig(node).containerLabelFontSizePx).toBe(11);
  });

  it('section overrides to 12px container label', () => {
    const node = createNode('section', {});
    expect(getDisplayConfig(node).containerLabelFontSizePx).toBe(12);
  });

  it('non-container types still have the default', () => {
    const node = createNode('rect', {});
    expect(getDisplayConfig(node).containerLabelFontSizePx).toBe(11);
  });
});
