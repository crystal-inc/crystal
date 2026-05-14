import { describe, it, expect } from 'vitest';
import { canAcceptChild, hasComponent } from '../../src/nodes/guards';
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

function makeSlice(parentId: string | null = null): BaseNode {
  return {
    id: 'slice1',
    type: 'slice',
    name: 'Slice',
    parentId,
    components: {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
    },
  };
}

function makeFrame(id = 'frame1'): BaseNode {
  return {
    id,
    type: 'frame',
    name: 'Frame',
    parentId: null,
    components: {
      transform: { x: 0, y: 0, width: 500, height: 500, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
      children: { clipContent: true, layout: null },
    },
  };
}

function makeRect(id = 'rect1'): BaseNode {
  return {
    id,
    type: 'rect',
    name: 'Rect',
    parentId: null,
    components: {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
    },
  };
}

describe('canAcceptChild — slice rules', () => {
  it('slice cannot accept any child', () => {
    const slice = makeSlice();
    const rect = makeRect();
    expect(canAcceptChild(slice, rect)).toBe(false);
  });

  it('slice cannot accept another slice as child', () => {
    const outer = makeSlice();
    outer.id = 'outerSlice';
    const inner = makeSlice();
    expect(canAcceptChild(outer, inner)).toBe(false);
  });

  it('slice can be parented to a frame (has children component)', () => {
    const frame = makeFrame();
    const slice = makeSlice();
    expect(canAcceptChild(frame, slice)).toBe(true);
  });

  it('slice cannot be parented to a rect (no children component)', () => {
    const rect = makeRect();
    const slice = makeSlice();
    expect(canAcceptChild(rect, slice)).toBe(false);
  });
});
