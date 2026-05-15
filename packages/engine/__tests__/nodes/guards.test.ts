import { describe, it, expect } from 'vitest';
import { hasComponent } from '../../src/nodes/guards';
import { canAcceptChild } from '../../src/nodes/typeConfig';
import type { BaseNode } from '../../src/nodes/types';

function makeNode(
  overrides: Partial<BaseNode['components']> = {},
  type: BaseNode['type'] = 'rect',
): BaseNode {
  return {
    id: 'test',
    type,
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

describe('component guards', () => {
  it('detects ComponentComponent', () => {
    const node = makeNode({ component: { isComponent: true } });
    expect(hasComponent(node, 'component')).toBe(true);
  });

  it('detects ComponentSetComponent', () => {
    const node = makeNode({ componentSet: { defaultVariantId: 'v1' } });
    expect(hasComponent(node, 'componentSet')).toBe(true);
  });

  it('detects InstanceComponent', () => {
    const node = makeNode({ instance: { mainComponentId: 'cs1', activeVariantId: 'v1' } });
    expect(hasComponent(node, 'instance')).toBe(true);
  });

  it('returns false when component flags absent', () => {
    const node = makeNode();
    expect(hasComponent(node, 'component')).toBe(false);
    expect(hasComponent(node, 'componentSet')).toBe(false);
    expect(hasComponent(node, 'instance')).toBe(false);
  });
});

describe('canAcceptChild — slice rules', () => {
  it('slice cannot accept any child', () => {
    const slice = makeNode({}, 'slice');
    const rect = makeNode();
    expect(canAcceptChild(slice, rect)).toBe(false);
  });

  it('slice cannot be parented to a frame (root-only)', () => {
    const frame = makeNode({ children: { clipContent: true, layout: null } }, 'frame');
    const slice = makeNode({}, 'slice');
    expect(canAcceptChild(frame, slice)).toBe(false);
  });

  it('slice cannot be parented to a rect either', () => {
    const rect = makeNode();
    const slice = makeNode({}, 'slice');
    expect(canAcceptChild(rect, slice)).toBe(false);
  });
});
