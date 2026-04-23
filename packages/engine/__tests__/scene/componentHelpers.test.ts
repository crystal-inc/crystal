import { describe, it, expect, beforeEach } from 'vitest';
import type { SceneGraph } from '../../src/scene';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import { setIdGenerator } from '@repo/shared/utils/id';
import { resolveChildrenIds, isInsideComponent, deepCloneSubtree } from '../../src/scene/componentHelpers';

let counter = 0;
beforeEach(() => {
  counter = 0;
  setIdGenerator(() => `n${++counter}`);
});

describe('resolveChildrenIds', () => {
  it('returns childrenIds for regular frame', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame');
    g.addNode(frame);
    const child = createNode('rect');
    g.addNode(child, frame.id);
    const result = resolveChildrenIds(g, g.getNode(frame.id)!);
    expect(result).toEqual([child.id]);
  });

  it('returns empty array for node without children', () => {
    const g = createStandaloneSceneGraph();
    const rect = createNode('rect');
    g.addNode(rect);
    expect(resolveChildrenIds(g, g.getNode(rect.id)!)).toEqual([]);
  });

  it('returns variant children for instance node', () => {
    const g = createStandaloneSceneGraph();
    const componentSet = createNode('frame');
    g.addNode(componentSet);
    const variant = createNode('frame');
    g.addNode(variant, componentSet.id);
    const variantChild = createNode('rect');
    g.addNode(variantChild, variant.id);

    g.updateComponent(componentSet.id, 'componentSet', { defaultVariantId: variant.id });
    g.updateComponent(componentSet.id, 'component', { isComponent: true });
    g.updateComponent(variant.id, 'component', { isComponent: true });

    const instance = createNode('frame');
    g.addNode(instance);
    g.updateComponent(instance.id, 'instance', {
      mainComponentId: componentSet.id,
      activeVariantId: variant.id,
    });

    const result = resolveChildrenIds(g, g.getNode(instance.id)!);
    expect(result).toEqual([variantChild.id]);
  });

  it('returns empty array for instance with missing variant', () => {
    const g = createStandaloneSceneGraph();
    const instance = createNode('frame');
    g.addNode(instance);
    g.updateComponent(instance.id, 'instance', {
      mainComponentId: 'missing',
      activeVariantId: 'also-missing',
    });
    expect(resolveChildrenIds(g, g.getNode(instance.id)!)).toEqual([]);
  });
});

describe('isInsideComponent', () => {
  it('returns false for root node', () => {
    const g = createStandaloneSceneGraph();
    const rect = createNode('rect');
    g.addNode(rect);
    expect(isInsideComponent(g, rect.id)).toBe(false);
  });

  it('returns true for child of component', () => {
    const g = createStandaloneSceneGraph();
    const comp = createNode('frame');
    g.addNode(comp);
    g.updateComponent(comp.id, 'component', { isComponent: true });
    const child = createNode('rect');
    g.addNode(child, comp.id);
    expect(isInsideComponent(g, child.id)).toBe(true);
  });

  it('returns true for nested component', () => {
    const g = createStandaloneSceneGraph();
    const outer = createNode('frame');
    g.addNode(outer);
    g.updateComponent(outer.id, 'component', { isComponent: true });
    const inner = createNode('frame');
    g.addNode(inner, outer.id);
    g.updateComponent(inner.id, 'component', { isComponent: true });
    expect(isInsideComponent(g, inner.id)).toBe(true);
  });

  it('returns false for top-level component', () => {
    const g = createStandaloneSceneGraph();
    const comp = createNode('frame');
    g.addNode(comp);
    g.updateComponent(comp.id, 'component', { isComponent: true });
    expect(isInsideComponent(g, comp.id)).toBe(false);
  });
});

describe('deepCloneSubtree', () => {
  it('clones a single node with fresh ID', () => {
    const g = createStandaloneSceneGraph();
    const rect = createNode('rect');
    g.addNode(rect);
    const clones = deepCloneSubtree(g, rect.id);
    expect(clones).toHaveLength(1);
    expect(clones[0]!.id).not.toBe(rect.id);
    expect(clones[0]!.type).toBe('rect');
    expect(clones[0]!.parentId).toBeNull();
  });

  it('clones a frame with children, preserving hierarchy', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame');
    g.addNode(frame);
    const child1 = createNode('rect');
    g.addNode(child1, frame.id);
    const child2 = createNode('ellipse');
    g.addNode(child2, frame.id);

    const clones = deepCloneSubtree(g, frame.id);
    expect(clones).toHaveLength(3);

    const clonedFrame = clones[0]!;
    const clonedChild1 = clones[1]!;
    const clonedChild2 = clones[2]!;

    expect(clonedFrame.id).not.toBe(frame.id);
    expect(clonedChild1.id).not.toBe(child1.id);

    // parentIds are remapped to new IDs
    expect(clonedChild1.parentId).toBe(clonedFrame.id);
    expect(clonedChild2.parentId).toBe(clonedFrame.id);
    // childrenIds are cleared — callers use addNode which rebuilds them
    expect(clonedFrame.components.children!.childrenIds).toEqual([]);
  });

  it('returns empty array for missing node', () => {
    const g = createStandaloneSceneGraph();
    expect(deepCloneSubtree(g, 'missing')).toEqual([]);
  });
});

