import { describe, it, expect } from 'vitest';
import { hasComponent } from '../../src/nodes/guards';
import type { BaseNode } from '../../src/nodes/types';

function makeNode(overrides: Partial<BaseNode['components']> = {}): BaseNode {
  return {
    id: 'test',
    type: 'rect',
    name: 'Test',
    parentId: null,
    components: {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      appearance: {
        opacity: 1,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
      ...overrides,
    },
  };
}

describe('hasComponent', () => {
  it('returns true when component is present', () => {
    const node = makeNode({ fills: { fills: [] } });
    expect(hasComponent(node, 'fills')).toBe(true);
  });

  it('returns false when component is absent', () => {
    const node = makeNode();
    expect(hasComponent(node, 'fills')).toBe(false);
  });

  it('returns false when component is undefined', () => {
    const node = makeNode({ fills: undefined });
    expect(hasComponent(node, 'fills')).toBe(false);
  });

  it('narrows the type correctly', () => {
    const node = makeNode({
      fills: {
        fills: [
          { paint: { type: 'solid', color: { r: 1, g: 1, b: 1, a: 1 } }, opacity: 1, visible: true },
        ],
      },
    });
    if (hasComponent(node, 'fills')) {
      expect(node.components.fills.fills).toHaveLength(1);
    }
  });
});
