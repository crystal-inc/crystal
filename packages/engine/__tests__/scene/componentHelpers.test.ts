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
  it('returns a plain frame’s children and an empty list for its leaf', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const child = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(frame);
    graph.addNode(child, frame.id);

    expect(resolveChildrenIds(graph, graph.getNode(frame.id)!)).toEqual([
      child.id,
    ]);
    expect(resolveChildrenIds(graph, graph.getNode(child.id)!)).toEqual([]);
  });

  it('does not expose instance children with either a resolved or missing variant', () => {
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

    const missingVariant = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    g.addNode(missingVariant);
    g.updateComponent(missingVariant.id, 'instance', {
      componentSetId: 'missing',
      variantId: 'also-missing',
    });
    expect(resolveChildrenIds(g, g.getNode(missingVariant.id)!)).toEqual([]);
  });
});

describe('isInsideComponent', () => {
  it('looks for a component among ancestors, excluding the node itself', () => {
    const graph = createStandaloneSceneGraph();
    const root = createNode('rect');
    const component = createNode('frame');
    const child = createNode('rect');
    const nested = createNode('frame');
    graph.addNode(root);
    graph.addNode(component);
    graph.updateComponent(component.id, 'componentVariant', {
      coordinates: {},
    });
    graph.addNode(child, component.id);
    graph.addNode(nested, component.id);
    graph.updateComponent(nested.id, 'componentVariant', { coordinates: {} });

    expect(isInsideComponent(graph, root.id)).toBe(false);
    expect(isInsideComponent(graph, component.id)).toBe(false);
    expect(isInsideComponent(graph, child.id)).toBe(true);
    expect(isInsideComponent(graph, nested.id)).toBe(true);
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

  it('clones an empty text node into a distinct fragment', () => {
    const graph = createStandaloneSceneGraph();
    const text = createNode('text', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(text);
    const original = graph.getNode(text.id)!;

    const clones = deepCloneSubtree(graph, text.id, 'independent');
    expect(clones).toHaveLength(1);
    expect(clones[0]!.components.text).toBeDefined();
    expect(clones[0]!.components.text!.doc).not.toBe(
      original.components.text!.doc,
    );
  });

  it('inserts a populated text clone and keeps its edits independent of the source', () => {
    const graph = createStandaloneSceneGraph();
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
    graph.addNode(text);

    const clones = deepCloneSubtree(graph, text.id, 'independent');
    expect(clones).toHaveLength(1);
    graph.addNode(clones[0]!);

    const original = graph.getNode(text.id)!;
    const clone = graph.getNode(clones[0]!.id)!;
    expect(clone.id).not.toBe(original.id);
    const originalJSON = yXmlFragmentToProsemirrorJSON(
      original.components.text!.doc,
    );
    const cloneFragment = clone.components.text!.doc;
    const cloneJSON = yXmlFragmentToProsemirrorJSON(cloneFragment);
    expect(cloneJSON).toEqual(originalJSON);
    expect(cloneJSON.content[0].content?.[0]?.text).toBe('Hello');

    const paragraph = textSchema.nodes.paragraph!.create(
      null,
      textSchema.text('World'),
    );
    prosemirrorJSONToYXmlFragment(
      textSchema,
      { type: 'doc', content: [paragraph.toJSON()] },
      cloneFragment,
    );
    expect(
      yXmlFragmentToProsemirrorJSON(cloneFragment).content[0].content?.[0]
        ?.text,
    ).toBe('World');

    const after = yXmlFragmentToProsemirrorJSON(
      graph.getNode(text.id)!.components.text!.doc,
    );
    expect(after).toEqual(originalJSON);
    expect(after.content).toHaveLength(1);
    expect(after.content[0].content?.[0]?.text).toBe('Hello');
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
