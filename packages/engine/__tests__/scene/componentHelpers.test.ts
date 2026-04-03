import { describe, it, expect, beforeEach } from 'vitest';
import { SceneGraph } from '../../src/scene/SceneGraph';
import { createNode, setIdGenerator } from '../../src/nodes/factory';
import { resolveChildrenIds } from '../../src/scene/componentHelpers';
import { isInsideComponent } from '../../src/scene/componentHelpers';

let counter = 0;
beforeEach(() => {
  counter = 0;
  setIdGenerator(() => `n${++counter}`);
});

describe('resolveChildrenIds', () => {
  it('returns childrenIds for regular frame', () => {
    const g = new SceneGraph();
    const frame = createNode('frame');
    g.addNode(frame);
    const child = createNode('rect');
    g.addNode(child, frame.id);
    const result = resolveChildrenIds(g, g.getNode(frame.id)!);
    expect(result).toEqual([child.id]);
  });

  it('returns empty array for node without children', () => {
    const g = new SceneGraph();
    const rect = createNode('rect');
    g.addNode(rect);
    expect(resolveChildrenIds(g, g.getNode(rect.id)!)).toEqual([]);
  });

  it('returns variant children for instance node', () => {
    const g = new SceneGraph();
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
    const g = new SceneGraph();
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
    const g = new SceneGraph();
    const rect = createNode('rect');
    g.addNode(rect);
    expect(isInsideComponent(g, rect.id)).toBe(false);
  });

  it('returns true for child of component', () => {
    const g = new SceneGraph();
    const comp = createNode('frame');
    g.addNode(comp);
    g.updateComponent(comp.id, 'component', { isComponent: true });
    const child = createNode('rect');
    g.addNode(child, comp.id);
    expect(isInsideComponent(g, child.id)).toBe(true);
  });

  it('returns true for nested component', () => {
    const g = new SceneGraph();
    const outer = createNode('frame');
    g.addNode(outer);
    g.updateComponent(outer.id, 'component', { isComponent: true });
    const inner = createNode('frame');
    g.addNode(inner, outer.id);
    g.updateComponent(inner.id, 'component', { isComponent: true });
    expect(isInsideComponent(g, inner.id)).toBe(true);
  });

  it('returns false for top-level component', () => {
    const g = new SceneGraph();
    const comp = createNode('frame');
    g.addNode(comp);
    g.updateComponent(comp.id, 'component', { isComponent: true });
    expect(isInsideComponent(g, comp.id)).toBe(false);
  });
});
