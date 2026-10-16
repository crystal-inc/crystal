import { describe, it, expect, beforeEach } from 'vitest';
import * as Y from 'yjs';
import {
  prosemirrorJSONToYXmlFragment,
  yXmlFragmentToProsemirrorJSON,
} from 'y-prosemirror';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import { textSchema } from '../../src/nodes/text/schema';
import { setIdGenerator } from '@repo/shared';
import {
  cloneSubtreeWithIdentity,
  deepCloneSubtree,
  isInsideComponent,
  isValidInstanceParent,
  resolveChildrenIds,
  withClonedSubtrees,
} from '../../src/scene/componentHelpers';
import { createCloneIdentityContext } from '../../src/nodes/cloneMode';
import { componentLayerId } from '../../src/scene/componentIdentity';
import { SceneGraph } from '../../src/scene/SceneGraph';

function ownedGraph() {
  const ydoc = new Y.Doc();
  return {
    ydoc,
    graph: new SceneGraph(ydoc, ydoc.getMap<Y.Map<unknown>>('nodes'), {
      kind: 'test',
    }),
  };
}

let counter = 0;
beforeEach(() => {
  counter = 0;
  setIdGenerator(() => `n${++counter}`);
});

describe('resolveChildrenIds', () => {
  it('returns childrenIds for regular frame', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    g.addNode(frame);
    const child = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    g.addNode(child, frame.id);
    const result = resolveChildrenIds(g, g.getNode(frame.id)!);
    expect(result).toEqual([child.id]);
  });

  it('returns empty array for node without children', () => {
    const g = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    g.addNode(rect);
    expect(resolveChildrenIds(g, g.getNode(rect.id)!)).toEqual([]);
  });

  it('does not expose shared variant node ids as children of an instance', () => {
    const g = createStandaloneSceneGraph();
    const componentSet = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    g.addNode(componentSet);
    const variant = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    g.addNode(variant, componentSet.id);
    const variantChild = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    g.addNode(variantChild, variant.id);

    g.updateComponent(componentSet.id, 'componentSet', {
      defaultVariantId: variant.id,
    });
    g.updateComponent(variant.id, 'componentVariant', { coordinates: {} });

    const instance = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    g.addNode(instance);
    g.updateComponent(instance.id, 'instance', {
      componentSetId: componentSet.id,
      variantId: variant.id,
    });

    const result = resolveChildrenIds(g, g.getNode(instance.id)!);
    expect(result).toEqual([]);
  });

  it('returns empty array for instance with missing variant', () => {
    const g = createStandaloneSceneGraph();
    const instance = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    g.addNode(instance);
    g.updateComponent(instance.id, 'instance', {
      componentSetId: 'missing',
      variantId: 'also-missing',
    });
    expect(resolveChildrenIds(g, g.getNode(instance.id)!)).toEqual([]);
  });
});

describe('isInsideComponent', () => {
  it('returns false for root node', () => {
    const g = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    g.addNode(rect);
    expect(isInsideComponent(g, rect.id)).toBe(false);
  });

  it('returns true for child of component', () => {
    const g = createStandaloneSceneGraph();
    const comp = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    g.addNode(comp);
    g.updateComponent(comp.id, 'componentVariant', { coordinates: {} });
    const child = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    g.addNode(child, comp.id);
    expect(isInsideComponent(g, child.id)).toBe(true);
  });

  it('returns true for nested component', () => {
    const g = createStandaloneSceneGraph();
    const outer = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    g.addNode(outer);
    g.updateComponent(outer.id, 'componentVariant', { coordinates: {} });
    const inner = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    g.addNode(inner, outer.id);
    g.updateComponent(inner.id, 'componentVariant', { coordinates: {} });
    expect(isInsideComponent(g, inner.id)).toBe(true);
  });

  it('returns false for top-level component', () => {
    const g = createStandaloneSceneGraph();
    const comp = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    g.addNode(comp);
    g.updateComponent(comp.id, 'componentVariant', { coordinates: {} });
    expect(isInsideComponent(g, comp.id)).toBe(false);
  });
});

describe('isValidInstanceParent', () => {
  it('rejects a plain frame nested inside a component', () => {
    const g = createStandaloneSceneGraph();
    const component = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    g.addNode(component);
    g.updateComponent(component.id, 'componentVariant', { coordinates: {} });
    const nestedFrame = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    g.addNode(nestedFrame, component.id);

    expect(isValidInstanceParent(nestedFrame, (id) => g.getNode(id))).toBe(
      false,
    );
  });
});

describe('deepCloneSubtree', () => {
  it('refreshes shared ancestry between roots and rejects using an ended clone scope', () => {
    const { graph, ydoc } = ownedGraph();
    const root = createNode('frame', {
      componentSet: { defaultVariantId: 'pending', variantAxes: [] },
    });
    const layer = { id: componentLayerId('shared') };
    const first = createNode('rect', { componentLayer: layer });
    const second = createNode('rect', { componentLayer: layer });
    graph.batchUpdate(() => {
      graph.addNode(root);
      graph.addNode(first, root.id);
      graph.addNode(second, root.id);
    });
    const paint = graph.getNode(first.id)!.components.fills!.fills[0]!.paint;
    Object.defineProperty(paint, 'type', {
      get: () => {
        graph.removeComponent(root.id, 'componentSet');
        return 'solid';
      },
    });
    let lateClone: (() => void) | undefined;
    try {
      const layerIds = withClonedSubtrees(
        graph,
        createCloneIdentityContext('independent'),
        (clone) => {
          lateClone = () => clone(second.id);
          return [clone(first.id), clone(second.id)].map(
            (copies) => copies[0]!.clone.components.componentLayer!.id,
          );
        },
      );
      expect(layerIds[0]).not.toBe(layerIds[1]);
      expect(lateClone).toThrow('Subtree clone calculation has ended');
    } finally {
      graph.destroy();
      ydoc.destroy();
    }
  });

  it('declines a revision capability replaced by an accessor during paint cloning', () => {
    const { graph, ydoc } = ownedGraph();
    const root = createNode('frame');
    const child = createNode('rect');
    graph.addNode(root);
    graph.addNode(child, root.id);
    const paint = graph.getNode(root.id)!.components.fills!.fills[0]!.paint;
    const before = Object.getOwnPropertyDescriptor(
      SceneGraph,
      'readNativeRevision',
    )!;
    let capabilityReads = 0;
    Object.defineProperty(paint, 'type', {
      get: () => {
        Object.defineProperty(SceneGraph, 'readNativeRevision', {
          get: () => {
            capabilityReads++;
            throw new Error('capability read');
          },
          configurable: true,
        });
        return 'solid';
      },
    });
    try {
      expect(
        cloneSubtreeWithIdentity(
          graph,
          root.id,
          createCloneIdentityContext('independent'),
        ),
      ).toHaveLength(2);
      expect(capabilityReads).toBe(0);
    } finally {
      Object.defineProperty(SceneGraph, 'readNativeRevision', before);
      graph.destroy();
      ydoc.destroy();
    }
  });

  it('keeps the family scope when paint introduces an inherited layer marker', () => {
    const { graph, ydoc } = ownedGraph();
    const root = createNode('frame', {
      componentSet: { defaultVariantId: 'pending', variantAxes: [] },
    });
    const first = createNode('rect');
    const second = createNode('rect');
    graph.batchUpdate(() => {
      graph.addNode(root);
      graph.addNode(first, root.id);
      graph.addNode(second, root.id);
    });
    const paint = graph.getNode(first.id)!.components.fills!.fills[0]!.paint;
    const before = Object.getOwnPropertyDescriptor(
      Object.prototype,
      'componentLayer',
    );
    Object.defineProperty(paint, 'type', {
      get: () => {
        Object.defineProperty(Object.prototype, 'componentLayer', {
          value: { id: componentLayerId('late-layer') },
          configurable: true,
          writable: true,
        });
        return 'solid';
      },
    });
    let layerIds: unknown[];
    try {
      const clones = cloneSubtreeWithIdentity(
        graph,
        root.id,
        createCloneIdentityContext('independent'),
      );
      layerIds = clones
        .filter(
          ({ sourceId }) => sourceId === first.id || sourceId === second.id,
        )
        .map(({ clone }) => clone.components.componentLayer?.id);
    } finally {
      if (before)
        Object.defineProperty(Object.prototype, 'componentLayer', before);
      else Reflect.deleteProperty(Object.prototype, 'componentLayer');
      graph.destroy();
      ydoc.destroy();
    }
    expect(layerIds).toHaveLength(2);
    expect(layerIds[0]).toBeDefined();
    expect(layerIds[0]).toBe(layerIds[1]);
    expect(layerIds[0]).not.toBe('late-layer');
  });

  it('retains parent-read errors for a foreign clone adapter without layer identity', () => {
    const root = createNode('rect');
    root.parentId = 'parent';
    const error = new Error('parent read');
    const adapter = {
      getNode: (id: string) => {
        if (id === root.id) return root;
        throw error;
      },
      getDescendants: () => [],
    };
    expect(() =>
      cloneSubtreeWithIdentity(
        adapter,
        root.id,
        createCloneIdentityContext('independent'),
      ),
    ).toThrow(error);
  });

  it('keeps foreign layer getters after the paint clone phase', () => {
    const root = createNode('rect');
    const parent = createNode('frame');
    root.parentId = parent.id;
    const events: string[] = [];
    const fills = root.components.fills;
    Object.defineProperty(root.components, 'fills', {
      get: () => {
        events.push('paint');
        return fills;
      },
    });
    const error = new Error('layer read');
    Object.defineProperty(root.components, 'componentLayer', {
      get: () => {
        events.push('layer');
        throw error;
      },
    });
    const adapter = {
      getNode: (id: string) => {
        if (id === parent.id) events.push('parent');
        return id === root.id ? root : parent;
      },
      getDescendants: () => [],
    };
    expect(() =>
      cloneSubtreeWithIdentity(
        adapter,
        root.id,
        createCloneIdentityContext('independent'),
      ),
    ).toThrow(error);
    expect(events[0]).toBe('parent');
    expect(events.indexOf('paint')).toBeLessThan(events.indexOf('layer'));
  });

  it('rechecks the native reader after paint cloning changes its methods', () => {
    const { graph, ydoc } = ownedGraph();
    const root = createNode('frame');
    const child = createNode('rect');
    graph.addNode(root);
    graph.addNode(child, root.id);
    const originalRead = graph.getNode.bind(graph);
    const paint = originalRead(root.id)!.components.fills!.fills[0]!.paint;
    const error = new Error('changed reader');
    Object.defineProperty(paint, 'type', {
      get: () => {
        graph.getNode = (id) => {
          if (id === root.id) throw error;
          return originalRead(id);
        };
        return 'solid';
      },
    });
    try {
      expect(() =>
        cloneSubtreeWithIdentity(
          graph,
          root.id,
          createCloneIdentityContext('independent'),
        ),
      ).toThrow(error);
    } finally {
      Reflect.deleteProperty(graph, 'getNode');
      graph.destroy();
      ydoc.destroy();
    }
  });

  it('points a copied component set at its OWN variant, not the original', () => {
    // A node's parent link is not its only reference. Copying a set while its
    // `defaultVariantId` still names the source's variant produces a duplicate
    // that renders — and follows every later edit to — the original component,
    // which reads as a copy that ignores everything done to it.
    const g = createStandaloneSceneGraph();
    const set = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },

      componentSet: { defaultVariantId: 'placeholder', variantAxes: [] },
    });
    g.addNode(set);
    const variant = createNode('frame', {
      transform: { x: 0, y: 0, width: 80, height: 80, rotation: 0 },
      componentVariant: { coordinates: {} },
    });
    g.addNode(variant, set.id);
    g.updateComponent(set.id, 'componentSet', { defaultVariantId: variant.id });

    const clones = deepCloneSubtree(g, set.id, 'independent');
    const [clonedSet, clonedVariant] = clones;

    expect(clonedSet!.components.componentSet?.defaultVariantId).toBe(
      clonedVariant!.id,
    );
    expect(clonedSet!.components.componentSet?.defaultVariantId).not.toBe(
      variant.id,
    );
  });

  it('points a copied instance at the copied component when both are inside the subtree', () => {
    const g = createStandaloneSceneGraph();
    const wrapper = createNode('frame', {
      transform: { x: 0, y: 0, width: 300, height: 300, rotation: 0 },
    });
    g.addNode(wrapper);
    const variant = createNode('frame', {
      transform: { x: 0, y: 0, width: 80, height: 80, rotation: 0 },
      componentVariant: { coordinates: {} },
    });
    g.addNode(variant, wrapper.id);
    const instance = createNode('frame', {
      transform: { x: 100, y: 0, width: 80, height: 80, rotation: 0 },
      instance: { componentSetId: variant.id, variantId: variant.id },
    });
    g.addNode(instance, wrapper.id);

    const clones = deepCloneSubtree(g, wrapper.id, 'independent');
    const clonedVariant = clones.find(
      (c) => c.components.componentVariant !== undefined,
    )!;
    const clonedInstance = clones.find(
      (c) => c.components.instance !== undefined,
    )!;

    expect(clonedInstance.components.instance?.componentSetId).toBe(
      clonedVariant.id,
    );
    expect(clonedInstance.components.instance?.variantId).toBe(
      clonedVariant.id,
    );
  });

  it('keeps an instance pointing outside the subtree at the original component', () => {
    // Duplicating a lone instance must keep it an instance of the SAME
    // component — the reference is not part of what was copied.
    const g = createStandaloneSceneGraph();
    const variant = createNode('frame', {
      transform: { x: 0, y: 0, width: 80, height: 80, rotation: 0 },
      componentVariant: { coordinates: {} },
    });
    g.addNode(variant);
    const instance = createNode('frame', {
      transform: { x: 200, y: 0, width: 80, height: 80, rotation: 0 },
      instance: { componentSetId: variant.id, variantId: variant.id },
    });
    g.addNode(instance);

    const [clone] = deepCloneSubtree(g, instance.id, 'independent');

    expect(clone!.components.instance?.componentSetId).toBe(variant.id);
    expect(clone!.components.instance?.variantId).toBe(variant.id);
  });

  it('clones a single node with fresh ID', () => {
    const g = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    g.addNode(rect);
    const clones = deepCloneSubtree(g, rect.id, 'independent');
    expect(clones).toHaveLength(1);
    expect(clones[0]!.id).not.toBe(rect.id);
    expect(clones[0]!.type).toBe('rect');
    expect(clones[0]!.parentId).toBeNull();
  });

  it('clones a frame with children, preserving hierarchy', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    g.addNode(frame);
    const child1 = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    g.addNode(child1, frame.id);
    const child2 = createNode('ellipse', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    g.addNode(child2, frame.id);

    const clones = deepCloneSubtree(g, frame.id, 'independent');
    expect(clones).toHaveLength(3);

    const clonedFrame = clones[0]!;
    const clonedChild1 = clones[1]!;
    const clonedChild2 = clones[2]!;

    expect(clonedFrame.id).not.toBe(frame.id);
    expect(clonedChild1.id).not.toBe(child1.id);

    // parentIds are remapped to new IDs — the child list is derived from
    // these when the clones are added via addNode, nothing extra needed.
    expect(clonedChild1.parentId).toBe(clonedFrame.id);
    expect(clonedChild2.parentId).toBe(clonedFrame.id);
  });

  it('returns empty array for missing node', () => {
    const g = createStandaloneSceneGraph();
    expect(deepCloneSubtree(g, 'missing', 'independent')).toEqual([]);
  });

  it('does not throw when cloning a text node (no DataCloneError)', () => {
    const g = createStandaloneSceneGraph();
    const text = createNode('text', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    g.addNode(text);
    expect(() => deepCloneSubtree(g, text.id, 'independent')).not.toThrow();
  });

  it('cloned text node has a different Y.XmlFragment instance from the original', () => {
    const g = createStandaloneSceneGraph();
    const text = createNode('text', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    g.addNode(text);
    const origNode = g.getNode(text.id)!;

    const clones = deepCloneSubtree(g, text.id, 'independent');
    expect(clones).toHaveLength(1);

    expect(clones[0]!.components.text).toBeDefined();
    expect(clones[0]!.components.text!.doc).not.toBe(
      origNode.components.text!.doc,
    );
  });

  it('cloned text node can be inserted into the graph without error', () => {
    const g = createStandaloneSceneGraph();
    // Seed the node with real content so the round-trip is exercised.
    const text = createNode('text', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    // Overwrite the factory's empty fragment with content-bearing one.
    const ydoc = new Y.Doc();
    const fragment = ydoc.get('text-doc', Y.XmlFragment);
    const docNode = textSchema.nodes.doc!.create(null, [
      textSchema.nodes.paragraph!.create(null, textSchema.text('Hello')),
    ]);
    prosemirrorJSONToYXmlFragment(textSchema, docNode.toJSON(), fragment);
    text.components.text!.doc = fragment;
    g.addNode(text);

    const clones = deepCloneSubtree(g, text.id, 'independent');
    expect(clones).toHaveLength(1);

    // addNode must not throw — the clone has its own Y.XmlFragment
    expect(() => g.addNode(clones[0]!)).not.toThrow();

    // Both nodes must exist in the graph with distinct ids
    const origInGraph = g.getNode(text.id);
    const cloneInGraph = g.getNode(clones[0]!.id);
    expect(origInGraph).toBeDefined();
    expect(cloneInGraph).toBeDefined();
    expect(cloneInGraph!.id).not.toBe(origInGraph!.id);
  });

  it('cloned text node PM JSON matches the original content', () => {
    const g = createStandaloneSceneGraph();
    const text = createNode('text', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const ydoc = new Y.Doc();
    const fragment = ydoc.get('text-doc', Y.XmlFragment);
    const docNode = textSchema.nodes.doc!.create(null, [
      textSchema.nodes.paragraph!.create(null, textSchema.text('Hello')),
    ]);
    prosemirrorJSONToYXmlFragment(textSchema, docNode.toJSON(), fragment);
    text.components.text!.doc = fragment;
    g.addNode(text);

    const clones = deepCloneSubtree(g, text.id, 'independent');
    g.addNode(clones[0]!);

    const origInGraph = g.getNode(text.id)!;
    const cloneInGraph = g.getNode(clones[0]!.id)!;

    const origJson = yXmlFragmentToProsemirrorJSON(
      origInGraph.components.text!.doc,
    );
    const cloneJson = yXmlFragmentToProsemirrorJSON(
      cloneInGraph.components.text!.doc,
    );
    expect(cloneJson).toEqual(origJson);
    expect(cloneJson.content[0].content?.[0]?.text).toBe('Hello');
  });

  it('mutating the cloned text fragment does NOT affect the original', () => {
    const g = createStandaloneSceneGraph();
    const text = createNode('text', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const ydoc = new Y.Doc();
    const fragment = ydoc.get('text-doc', Y.XmlFragment);
    const docNode = textSchema.nodes.doc!.create(null, [
      textSchema.nodes.paragraph!.create(null, textSchema.text('Hello')),
    ]);
    prosemirrorJSONToYXmlFragment(textSchema, docNode.toJSON(), fragment);
    text.components.text!.doc = fragment;
    g.addNode(text);

    const clones = deepCloneSubtree(g, text.id, 'independent');
    g.addNode(clones[0]!);

    const cloneInGraph = g.getNode(clones[0]!.id)!;
    const cloneFragment = cloneInGraph.components.text!.doc;

    // Append a new paragraph to the clone's fragment.
    const newPara = textSchema.nodes.paragraph!.create(
      null,
      textSchema.text('World'),
    );
    prosemirrorJSONToYXmlFragment(
      textSchema,
      { type: 'doc', content: [newPara.toJSON()] },
      cloneFragment,
    );

    // The original fragment must remain unchanged.
    const origInGraph = g.getNode(text.id)!;
    const origJson = yXmlFragmentToProsemirrorJSON(
      origInGraph.components.text!.doc,
    );
    expect(origJson.content).toHaveLength(1);
    expect(origJson.content[0].content?.[0]?.text).toBe('Hello');
  });
});
