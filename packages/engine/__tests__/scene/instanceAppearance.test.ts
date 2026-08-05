import { describe, expect, it } from 'vitest';
import { createInstanceNode } from '@repo/engine/nodes';
import { createStandaloneSceneGraph, createTestNode } from '@repo/engine/testing';
import {
  materializeInstanceCollectionOverride,
  resolveInstanceCollection,
} from '@repo/engine/scene';
import { solidFill } from '@repo/paint';

describe('resolveInstanceCollection', () => {
  it('returns the active variant collection when an instance has no override', () => {
    const graph = createStandaloneSceneGraph();
    const inheritedFill = solidFill({ r: 1, g: 0, b: 0, a: 1 });
    const variant = createTestNode('frame', { fills: { fills: [inheritedFill] } });
    graph.addNode(variant);

    const base = createTestNode('frame', {
      instance: { mainComponentId: 'set', activeVariantId: variant.id },
    });
    const { fills: _fills, strokes: _strokes, effects: _effects, ...components } = base.components;
    const instance = { ...base, components };
    graph.addNode(instance);

    expect(resolveInstanceCollection(graph, instance, 'fills')).toEqual({
      fills: [inheritedFill],
    });
  });

  it('treats an explicit empty instance collection as an override', () => {
    const graph = createStandaloneSceneGraph();
    const inheritedFill = solidFill({ r: 1, g: 0, b: 0, a: 1 });
    const variant = createTestNode('frame', { fills: { fills: [inheritedFill] } });
    graph.addNode(variant);
    const instance = createInstanceNode({
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      mainComponentId: 'set',
      activeVariantId: variant.id,
    });
    instance.components.fills = { fills: [] };
    graph.addNode(instance);

    expect(resolveInstanceCollection(graph, instance, 'fills')).toEqual({ fills: [] });
  });

  it('materializes the complete effective collection only for the first override', () => {
    const graph = createStandaloneSceneGraph();
    const inheritedFills = [
      solidFill({ r: 1, g: 0, b: 0, a: 1 }),
      solidFill({ r: 1, g: 1, b: 1, a: 0.2 }),
    ];
    const variant = createTestNode('frame', { fills: { fills: inheritedFills } });
    graph.addNode(variant);
    const instance = createInstanceNode({
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      mainComponentId: 'set',
      activeVariantId: variant.id,
    });
    graph.addNode(instance);

    expect(
      materializeInstanceCollectionOverride(graph, instance.id, 'fills', inheritedFills),
    ).toBe(true);
    expect(graph.getNode(instance.id)?.components.fills?.fills).toEqual(inheritedFills);
    expect(
      materializeInstanceCollectionOverride(graph, instance.id, 'fills', []),
    ).toBe(false);
    expect(graph.getNode(instance.id)?.components.fills?.fills).toEqual(inheritedFills);
  });
});
