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

describe('canAcceptChild — frame happy paths', () => {
  function makeFrame(id = 'frame'): BaseNode {
    return {
      ...makeNode({ children: { clipContent: true, layout: null } }, 'frame'),
      id,
    };
  }

  it('frame accepts a plain rect', () => {
    expect(canAcceptChild(makeFrame(), makeNode())).toBe(true);
  });

  it('frame accepts a nested frame', () => {
    expect(canAcceptChild(makeFrame('outer'), makeFrame('inner'))).toBe(true);
  });
});

describe('canAcceptChild — component/variant rules', () => {
  function makeFrame(id = 'frame'): BaseNode {
    return {
      ...makeNode({ children: { clipContent: true, layout: null } }, 'frame'),
      id,
    };
  }

  function makeComponentSet(id: string): BaseNode {
    return {
      ...makeNode(
        {
          children: { clipContent: true, layout: null },
          component: { isComponent: true },
          componentSet: { defaultVariantId: 'v1' },
        },
        'frame',
      ),
      id,
    };
  }

  function makeVariant(id: string, parentId: string): BaseNode {
    return {
      ...makeNode(
        { children: { clipContent: true, layout: null }, component: { isComponent: true } },
        'frame',
      ),
      id,
      parentId,
    };
  }

  it('componentSet accepts its own variant (parentId === set.id)', () => {
    const set = makeComponentSet('set-1');
    const variant = makeVariant('v1', 'set-1');
    expect(canAcceptChild(set, variant)).toBe(true);
  });

  it('componentSet rejects a foreign variant', () => {
    const set = makeComponentSet('set-1');
    const foreign = makeVariant('v2', 'set-2');
    expect(canAcceptChild(set, foreign)).toBe(false);
  });

  it('frame rejects a bare variant (variants must live inside a componentSet)', () => {
    const variant = makeVariant('v1', 'set-1');
    expect(canAcceptChild(makeFrame(), variant)).toBe(false);
  });

  it('frame accepts a componentSet (carries both markers but is a top-level container)', () => {
    expect(canAcceptChild(makeFrame(), makeComponentSet('set-1'))).toBe(true);
  });
});

describe('canAcceptChild — instance rules', () => {
  function makeFrame(id = 'frame'): BaseNode {
    return {
      ...makeNode({ children: { clipContent: true, layout: null } }, 'frame'),
      id,
    };
  }

  function makeInstance(id: string, mainComponentId: string): BaseNode {
    return {
      ...makeNode({ instance: { mainComponentId, activeVariantId: 'v1' } }),
      id,
    };
  }

  it('instance is read-only (cannot accept any child)', () => {
    const inst = makeInstance('i1', 'set-1');
    expect(canAcceptChild(inst, makeNode())).toBe(false);
  });

  it('frame accepts an instance referencing an unrelated set', () => {
    const frame = makeFrame('frame');
    const inst = makeInstance('i1', 'set-1');
    expect(canAcceptChild(frame, inst)).toBe(true);
  });

  it('cycle prevention: cannot drop instance into its own source set', () => {
    const set: BaseNode = {
      ...makeNode(
        {
          children: { clipContent: true, layout: null },
          component: { isComponent: true },
          componentSet: { defaultVariantId: 'v1' },
        },
        'frame',
      ),
      id: 'set-1',
    };
    const inst = makeInstance('i1', 'set-1');
    expect(canAcceptChild(set, inst)).toBe(false);
  });
});
