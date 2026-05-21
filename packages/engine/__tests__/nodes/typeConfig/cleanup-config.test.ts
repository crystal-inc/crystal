import { describe, it, expect } from 'vitest';
import { createNode, getCleanupConfig, getCreationConfigByType } from '@repo/engine/nodes';

describe('cleanup config', () => {
  it('rect has no cleanup.validate by default', () => {
    const node = createNode('rect', { transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 } });
    expect(getCleanupConfig(node).validate).toBeUndefined();
  });
});

describe('creation.clickCreateSize', () => {
  it('rect defaults to 100x100', () => {
    expect(getCreationConfigByType('rect').clickCreateSize).toEqual({ width: 100, height: 100 });
  });

  it('frame defaults to 100x100', () => {
    expect(getCreationConfigByType('frame').clickCreateSize).toEqual({ width: 100, height: 100 });
  });
});
