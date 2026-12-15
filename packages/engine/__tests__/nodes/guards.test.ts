import { describe, it, expect, vi } from 'vitest';
import { hasComponent } from '../../src/nodes/guards';
import {
  canAcceptChild,
  canAcceptChildInGraph,
} from '../../src/nodes/typeConfig';
import { createStandaloneSceneGraph } from '../../src/testing';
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
  it('distinguishes an absent or undefined component from a present empty one', () => {
    const node = makeNode();
    expect(hasComponent(node, 'fills')).toBe(false);

    node.components.fills = undefined;
    expect(hasComponent(node, 'fills')).toBe(false);

    node.components.fills = { fills: [] };
    expect(hasComponent(node, 'fills')).toBe(true);
  });

  it('narrows a present component to its concrete type', () => {
    const node = makeNode({
      fills: {
        fills: [
          {
            paint: { type: 'solid', color: { r: 1, g: 1, b: 1, a: 1 } },
            opacity: 1,
            visible: true,
          },
        ],
      },
    });
    if (!hasComponent(node, 'fills')) throw new Error('Expected fills');
    expect(node.components.fills.fills).toHaveLength(1);
  });
});

function makeFrame(id: string): BaseNode {
  return {
    ...makeNode(
      { children: { clipContent: true, flexLayout: undefined } },
      'frame',
    ),
    id,
  };
}

function makeSet(id: string): BaseNode {
  const node = makeFrame(id);
  node.components.componentSet = { defaultVariantId: 'v1', variantAxes: [] };
  return node;
}

function makeVariant(id: string, parentId: string): BaseNode {
  const node = makeFrame(id);
  node.components.componentVariant = { coordinates: {} };
  node.parentId = parentId;
  return node;
}

function makeInstance(id: string, componentSetId: string): BaseNode {
  return {
    ...makeNode({ instance: { componentSetId, variantId: 'v1' } }, 'frame'),
    id,
  };
}

describe('canAcceptChild', () => {
  it('keeps an export slice from accepting a child', () => {
    const slice = { ...makeNode({}, 'slice'), id: 'slice' };
    expect(canAcceptChild(slice, makeNode())).toBe(false);
  });

  it('admits a set’s own variant and blocks foreign or bare variants', () => {
    const frame = makeFrame('frame');
    const set = makeSet('set-1');
    const own = makeVariant('v1', set.id);
    const foreign = makeVariant('v2', 'set-2');

    expect(canAcceptChild(set, own)).toBe(true);
    expect(canAcceptChild(set, foreign)).toBe(false);
    expect(canAcceptChild(frame, own)).toBe(false);
    expect(canAcceptChild(frame, set)).toBe(true);
  });

  it('admits instances into unrelated containers but keeps instance content read-only', () => {
    const instance = makeInstance('i1', 'set-1');
    expect(canAcceptChild(makeFrame('frame'), instance)).toBe(true);
    expect(canAcceptChild(instance, makeNode())).toBe(false);
  });

  it('does not walk a moving subtree when its destination is outside any component', () => {
    const graph = createStandaloneSceneGraph();
    const source = makeFrame('source');
    const moved = makeFrame('moved');
    const destination = makeFrame('destination');
    graph.addNode(source);
    graph.addNode(moved, source.id);
    graph.addNode(makeInstance('nested-instance', 'unrelated-set'), moved.id);
    graph.addNode(destination, source.id);
    const descendants = vi.spyOn(graph, 'getDescendants');

    expect(canAcceptChildInGraph(graph, destination, moved)).toBe(true);
    expect(descendants).not.toHaveBeenCalled();
  });

  it('does not walk the destination or incoming subtree for a new ordinary leaf', () => {
    const graph = createStandaloneSceneGraph();
    const set = makeSet('set');
    const variant = makeVariant('v1', set.id);
    graph.addNode(set);
    graph.addNode(variant, set.id);
    const ancestors = vi.spyOn(graph, 'getAncestors');
    const descendants = vi.spyOn(graph, 'getDescendants');

    expect(canAcceptChildInGraph(graph, variant, makeNode())).toBe(true);
    expect(ancestors).not.toHaveBeenCalled();
    expect(descendants).not.toHaveBeenCalled();
  });

  it('rejects an instance under an ancestor that is its source set', () => {
    const inner = makeFrame('inner-frame');
    const set = makeSet('set-1');
    const instance = makeInstance('i1', set.id);

    expect(canAcceptChild(inner, instance, () => [set])).toBe(false);
  });

  it('rejects a move into a set when the only reference to it is inside the moved subtree', () => {
    const set = makeSet('set-1');
    const variant = makeVariant('v1', set.id);
    const unrelated = makeInstance('unrelated', 'set-2');
    const descendant = makeInstance('desc', set.id);

    // The set already owns this variant. Its ordinary parent validation must
    // pass before the descendant-instance validator can decide the outcome.
    expect(canAcceptChild(set, variant)).toBe(true);
    expect(
      canAcceptChild(set, variant, undefined, (id) =>
        id === variant.id ? [unrelated] : [],
      ),
    ).toBe(true);
    expect(
      canAcceptChild(set, variant, undefined, (id) =>
        id === variant.id ? [descendant] : [],
      ),
    ).toBe(false);
  });

  it('rejects an instance under a set that its own set already renders, at any depth', () => {
    // Card holds an instance of Badge; Badge holds an instance of Button.
    // Button's "Icon slot" may take neither Card nor Badge, but takes Tag.
    const descendants: Record<string, BaseNode[]> = {
      card: [makeInstance('badge-in-card', 'badge')],
      badge: [makeInstance('button-in-badge', 'button')],
    };
    const getDescendants = (id: string) => descendants[id] ?? [];
    const button = makeSet('button');
    const slot = makeFrame('icon-slot');
    const ancestors = () => [makeVariant('button-variant', button.id), button];

    for (const setId of ['card', 'badge'])
      expect(
        canAcceptChild(
          slot,
          makeInstance(`${setId}-1`, setId),
          ancestors,
          getDescendants,
        ),
        setId,
      ).toBe(false);
    expect(
      canAcceptChild(
        slot,
        makeInstance('tag-1', 'tag'),
        ancestors,
        getDescendants,
      ),
    ).toBe(true);
  });
});
