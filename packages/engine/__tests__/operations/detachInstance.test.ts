import { describe, expect, it } from 'vitest';
import { createInstanceNode, hasComponent } from '@repo/engine/nodes';
import { detachInstanceInPlace } from '@repo/engine/operations';
import { createStandaloneSceneGraph, createTestNode } from '@repo/engine/testing';
import { solidFill } from '@repo/paint';
import { uniformValue } from '@repo/shared';

describe('detachInstanceInPlace', () => {
  it('turns an instance into a plain frame without changing what it displays', () => {
    const graph = createStandaloneSceneGraph();
    const inheritedFill = solidFill({ r: 1, g: 0.2, b: 0.27, a: 1 });
    const set = createTestNode('frame', {
      component: { isComponent: true },
      componentSet: { defaultVariantId: 'placeholder' },
    });
    graph.addNode(set);

    const variant = createTestNode('frame', {
      component: { isComponent: true },
      children: { clipContent: false },
      fills: { fills: [inheritedFill] },
      cornerRadius: { cornerRadius: uniformValue(12) },
    });
    graph.addNode(variant, set.id);
    graph.updateComponent(set.id, 'componentSet', {
      defaultVariantId: variant.id,
    });

    const child = createTestNode('rect');
    graph.addNode(child, variant.id);
    const instance = createInstanceNode({
      transform: { x: 240, y: 20, width: 100, height: 100, rotation: 0 },
      mainComponentId: set.id,
      activeVariantId: variant.id,
    });
    graph.addNode(instance);

    expect(detachInstanceInPlace(graph, instance.id)).toBeNull();

    const detached = graph.getNode(instance.id)!;
    expect(hasComponent(detached, 'instance')).toBe(false);
    expect(detached.components.children?.clipContent).toBe(false);
    expect(detached.components.fills?.fills).toEqual([inheritedFill]);
    expect(detached.components.cornerRadius?.cornerRadius).toEqual(
      uniformValue(12),
    );
    const detachedChildren = graph.getChildren(instance.id);
    expect(detachedChildren).toHaveLength(1);
    expect(detachedChildren[0]!.id).not.toBe(child.id);
    expect(detachedChildren[0]!.type).toBe('rect');
  });

  it('reports a non-instance without mutating it', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createTestNode('frame');
    graph.addNode(frame);

    expect(detachInstanceInPlace(graph, frame.id)).toMatchObject({
      code: 'not-instance',
    });
    expect(graph.getNode(frame.id)).toEqual(frame);
  });
});
