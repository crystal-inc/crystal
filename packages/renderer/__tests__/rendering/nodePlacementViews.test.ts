import { describe, expect, it } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
} from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { LocalScene, readNodePlacement } from '@repo/engine/scene';
import {
  effectiveSceneGraph,
  effectiveInstanceRootGraph,
} from '../../src/rendering/helpers/effectiveSceneGraph';
import { projectedSceneGraph } from '../../src/rendering/helpers/projectedSceneGraph';

describe('node placement follows each scene view', () => {
  it('reads local, restored and successively projected placement', () => {
    const graph = createStandaloneSceneGraph(),
      node = createNode('rect'),
      parent = createNode('frame');
    graph.addNode(node);
    graph.addNode(parent);
    const local = new LocalScene(graph),
      owner = local.forOwner('placement-test');
    owner.reparent(node.id, parent.id);
    owner.overrideNode(node.id, { transform: { x: 40, y: 50 } });
    const ghost = createNode('ellipse');
    owner.addGhost(ghost, parent.id);
    const patches = new Map([[node.id, { y: 70 }]]);
    const view = effectiveSceneGraph(graph, local, patches);
    for (const id of [node.id, ghost.id]) {
      const value = view.getNode(id)!;
      expect(readNodePlacement(view, id)).toEqual({
        parentId: value.parentId,
        transform: value.components.transform,
      });
    }
    expect(readNodePlacement(view, node.id)?.parentId).toBe(parent.id);
    expect(readNodePlacement(view, node.id)?.transform.y).toBe(70);
    owner.setHidden(node.id, true);
    expect(readNodePlacement(view, node.id)).toBeUndefined();
    owner.clear();
    expect(readNodePlacement(view, ghost.id)).toBeUndefined();
    expect(readNodePlacement(view, node.id)?.transform.y).toBe(70);
    patches.clear();
    expect(readNodePlacement(view, node.id)).toEqual(
      readNodePlacement(graph, node.id),
    );

    const project = (id: string) => {
      const value = graph.getNode(id);
      return (
        value && {
          ...value,
          components: {
            ...value.components,
            transform: { ...value.components.transform, x: 91 },
          },
        }
      );
    };
    const projected = projectedSceneGraph(graph, project);
    expect(readNodePlacement(projected, node.id)?.transform.x).toBe(91);
    const next = projectedSceneGraph(projected, (id) => {
      const value = projected.getNode(id);
      return (
        value && {
          ...value,
          components: {
            ...value.components,
            transform: { ...value.components.transform, y: 44 },
          },
        }
      );
    });
    expect(readNodePlacement(next, node.id)?.transform).toMatchObject({
      x: 91,
      y: 44,
    });
    graph.destroy();
  });
  it('reads unresolved and resolved roots from their own component views', () => {
    const graph = createStandaloneSceneGraph(),
      node = createNode('frame', {
        instance: {
          componentSetId: 'missing-set',
          variantId: 'missing-variant',
        },
      });
    graph.addNode(node);
    const projected = projectedSceneGraph(graph, (id) => {
      const v = graph.getNode(id);
      return (
        v && {
          ...v,
          components: {
            ...v.components,
            transform: { ...v.components.transform, x: 55 },
          },
        }
      );
    });
    const components = {
      resolveComponentSet: () => undefined,
      getComponentSet: () => undefined,
      getVariant: () => undefined,
      getVariantLayer: () => undefined,
      getInstances: () => [],
    };
    const view = effectiveInstanceRootGraph({
      pageId: 'p',
      graph: projected,
      components,
    });
    const value = view.getNode(node.id)!;
    expect(readNodePlacement(view, node.id)).toEqual({
      parentId: value.parentId,
      transform: value.components.transform,
    });
    expect(readNodePlacement(view, node.id)?.transform.x).toBe(55);

    const set = createNode('frame', {
      componentSet: { defaultVariantId: 'placement-variant', variantAxes: [] },
    });
    const variant = {
      ...createNode('frame', {
        transform: { x: 10, y: 15, width: 300, height: 200, rotation: 20 },
        componentVariant: { coordinates: {} },
      }),
      id: 'placement-variant',
    };
    const instance = createNode('frame', {
      transform: { x: 71, y: 45, width: 300, height: 200, rotation: 30 },
      instance: { componentSetId: set.id, variantId: variant.id },
    });
    graph.addNode(set);
    graph.addNode(variant, set.id);
    graph.addNode(instance);
    const componentIndex = createTestComponentIndex(graph, 'p');
    const check = (expected: {
      x: number;
      width: number;
      height: number;
      rotation: number;
    }) => {
      const view = effectiveInstanceRootGraph({
        pageId: 'p',
        graph,
        components: componentIndex,
      });
      const value = view.getNode(instance.id)!;
      const placement = readNodePlacement(view, instance.id);
      expect(placement).toEqual({
        parentId: value.parentId,
        transform: value.components.transform,
      });
      expect(placement?.transform).toMatchObject(expected);
    };
    check({ x: 71, width: 300, height: 200, rotation: 30 });
    graph.updateComponent(variant.id, 'transform', { width: 415, height: 270 });
    check({ x: 71, width: 415, height: 270, rotation: 30 });
    graph.updateComponent(instance.id, 'transform', { x: 99, rotation: 45 });
    check({ x: 99, width: 415, height: 270, rotation: 45 });
    graph.destroy();
  });
});
