import { describe, expect, it } from 'vitest';
import { createInstanceNode } from '@repo/engine/nodes';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import {
  materializeInstanceCollectionOverride,
  resolveEffectiveInstanceBody,
  resolveInstanceAppearanceWrapper,
  resolveInstanceCollectionItems,
} from '@repo/engine/scene';
import { solidFill } from '@repo/paint';

describe('resolveInstanceCollectionItems', () => {
  it('returns the active variant collection when an instance has no override', () => {
    const graph = createStandaloneSceneGraph();
    const inheritedFill = solidFill({ r: 1, g: 0, b: 0, a: 1 });
    const variant = createTestNode('frame', {
      fills: { fills: [inheritedFill] },
    });
    graph.addNode(variant);

    const base = createTestNode('frame', {
      instance: { componentSetId: 'set', variantId: variant.id },
    });
    const {
      fills: _fills,
      strokes: _strokes,
      effects: _effects,
      ...components
    } = base.components;
    const instance = { ...base, components };
    graph.addNode(instance);

    expect(
      resolveInstanceCollectionItems(graph, instance, 'fills'),
    ).toMatchObject([inheritedFill]);
  });

  it('treats an explicit empty instance collection as an override', () => {
    const graph = createStandaloneSceneGraph();
    const inheritedFill = solidFill({ r: 1, g: 0, b: 0, a: 1 });
    const variant = createTestNode('frame', {
      fills: { fills: [inheritedFill] },
    });
    graph.addNode(variant);
    const instance = createInstanceNode({
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      componentSetId: 'set',
      variantId: variant.id,
    });
    instance.components.fills = { fills: [] };
    graph.addNode(instance);

    expect(resolveInstanceCollectionItems(graph, instance, 'fills')).toEqual(
      [],
    );
  });

  it('materializes the complete effective collection only for the first override', () => {
    const graph = createStandaloneSceneGraph();
    const inheritedFills = [
      solidFill({ r: 1, g: 0, b: 0, a: 1 }),
      solidFill({ r: 1, g: 1, b: 1, a: 0.2 }),
    ];
    const variant = createTestNode('frame', {
      fills: { fills: inheritedFills },
    });
    graph.addNode(variant);
    const instance = createInstanceNode({
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      componentSetId: 'set',
      variantId: variant.id,
    });
    graph.addNode(instance);

    expect(
      materializeInstanceCollectionOverride(
        graph,
        instance.id,
        'fills',
        inheritedFills,
      ),
    ).toBe(true);
    expect(graph.getNode(instance.id)?.components.fills?.fills).toMatchObject(
      inheritedFills,
    );
    expect(
      materializeInstanceCollectionOverride(graph, instance.id, 'fills', []),
    ).toBe(false);
    expect(graph.getNode(instance.id)?.components.fills?.fills).toMatchObject(
      inheritedFills,
    );
  });
});

describe('resolveEffectiveInstanceBody', () => {
  it('keeps instance placement while inheriting source-owned body components', () => {
    const variant = createTestNode('frame', {
      transform: { x: 300, y: 400, width: 80, height: 60, rotation: 0 },
      appearance: { opacity: 0.3 },
      fills: { fills: [solidFill({ r: 1, g: 0, b: 0, a: 1 })] },
      cornerRadius: {
        cornerRadius: { kind: 'uniform', value: 12 },
      },
      cornerSmoothing: { cornerSmoothing: 0.5 },
      children: { clipContent: true },
    });
    const instance = createInstanceNode({
      transform: { x: 10, y: 20, width: 80, height: 60, rotation: 15 },
      componentSetId: 'set',
      variantId: variant.id,
    });
    instance.components.effects = { effects: [] };

    const effective = resolveEffectiveInstanceBody(instance, variant);

    expect(effective.components.transform).toBe(instance.components.transform);
    expect(effective.components.appearance).toBe(variant.components.appearance);
    expect(effective.components.fills).toBe(variant.components.fills);
    expect(effective.components.cornerRadius).toBe(
      variant.components.cornerRadius,
    );
    expect(effective.components.cornerSmoothing).toBe(
      variant.components.cornerSmoothing,
    );
    expect(effective.components.children).toBe(variant.components.children);
    expect(effective.components.effects).toBe(instance.components.effects);

    const wrapper = resolveInstanceAppearanceWrapper(instance);
    expect(wrapper.components).toEqual({
      transform: instance.components.transform,
      appearance: instance.components.appearance,
    });
  });
});
