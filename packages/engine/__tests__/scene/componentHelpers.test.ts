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
  autoFitInset,
  deepCloneSubtree,
  deepCloneForest,
  isInsideComponent,
  isValidInstanceParent,
  resolveChildrenIds,
} from '../../src/scene/componentHelpers';

let counter = 0;
beforeEach(() => {
  counter = 0;
  setIdGenerator(() => `n${++counter}`);
});

describe('deepCloneForest', () => {
  it('preserves cross-root component references and external references independently', () => {
    const graph = createStandaloneSceneGraph();
    const website = createNode('frame');
    const family = createNode('frame', {
      componentSet: { defaultVariantId: 'pending', variantAxes: [] },
    });
    const variant = createNode('frame', {
      componentVariant: { coordinates: {} },
    });
    graph.addNode(website);
    graph.addNode(family);
    graph.addNode(variant, family.id);
    graph.updateComponent(family.id, 'componentSet', {
      defaultVariantId: variant.id,
      variantAxes: [],
    });
    const internal = createNode('frame', {
      instance: { componentSetId: family.id, variantId: variant.id },
    });
    const external = createNode('frame', {
      instance: {
        componentSetId: 'external-set',
        variantId: 'external-variant',
      },
    });
    graph.addNode(internal, website.id);
    graph.addNode(external, website.id);

    const [siteNodes, definitionNodes] = deepCloneForest(
      graph,
      [website.id, family.id],
      'independent',
    );

    const [siteCopy, internalCopy, externalCopy] = siteNodes!;
    const [familyCopy, variantCopy] = definitionNodes!;
    expect(internalCopy!.components.instance).toEqual({
      componentSetId: familyCopy!.id,
      variantId: variantCopy!.id,
    });
    expect(externalCopy!.components.instance).toEqual(
      external.components.instance,
    );
    expect(internalCopy!.parentId).toBe(siteCopy!.id);
    expect(variantCopy!.parentId).toBe(familyCopy!.id);
    expect(familyCopy!.components.componentSet!.defaultVariantId).toBe(
      variantCopy!.id,
    );
    expect(siteCopy!.parentId).toBeNull();
    expect(familyCopy!.parentId).toBeNull();
  });

  it('rejects overlapping roots before a caller can materialize an ambiguous copy', () => {
    const graph = createStandaloneSceneGraph();
    const parent = createNode('frame');
    const child = createNode('rect');
    graph.addNode(parent);
    graph.addNode(child, parent.id);
    expect(() =>
      deepCloneForest(graph, [parent.id, child.id], 'independent'),
    ).toThrow('disjoint subtrees');
    expect(deepCloneForest(graph, ['missing'], 'independent')).toEqual([[]]);
  });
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

describe('autoFitInset', () => {
  const variant = () =>
    createNode('frame', { componentVariant: { coordinates: {} } });

  it('is the set padding around two or more variants and none around one', () => {
    const set = createNode('frame', {
      componentSet: { defaultVariantId: 'v', variantAxes: [] },
    });
    expect(autoFitInset(set, [variant(), variant()])).toBe(20);
    expect(autoFitInset(set, [variant()])).toBe(0);
  });

  it('is the type padding for a container that is not a set', () => {
    expect(autoFitInset(createNode('group'), [createNode('rect')])).toBe(0);
  });
});
