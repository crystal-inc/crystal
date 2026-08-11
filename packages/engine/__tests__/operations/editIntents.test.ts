import { describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph, createTestNode } from '../../src/testing';
import {
  componentLayerId,
  type ComponentIndexReader,
} from '../../src/scene';
import { planEditIntent } from '../../src/operations';

const PAGE_ID = 'page';

const emptyComponents: ComponentIndexReader = {
  getComponentSet: () => undefined,
  getVariant: () => undefined,
  getVariantLayer: () => undefined,
  getInstances: () => [],
};

describe('semantic edit intent planning', () => {
  it('plans one allowed property as the same effective value and node write', () => {
    const graph = createStandaloneSceneGraph();
    const node = createTestNode('rect', { appearance: { opacity: 1 } });
    node.id = 'rect';
    graph.addNode(node);

    const result = planEditIntent(
      { pageId: PAGE_ID, graph, components: emptyComponents },
      {
        kind: 'set-property',
        target: { kind: 'node', nodeId: node.id },
        property: {
          kind: 'component-field',
          component: 'appearance',
          path: ['opacity'],
        },
        value: 0.4,
      },
    );

    expect(result.decision).toEqual({ enabled: true });
    if (!result.ok) throw new Error('expected an edit plan');
    expect(result.plan.effectiveNode.components.appearance.opacity).toBe(0.4);
    expect(result.plan.write).toMatchObject({
      kind: 'node-property',
      nodeId: node.id,
      value: { kind: 'value', value: 0.4 },
    });
  });

  it('rejects a restricted instance-layer property before producing a write', () => {
    const fixture = instanceLayerFixture();

    const result = planEditIntent(
      fixture.context,
      {
        kind: 'set-property',
        target: fixture.target,
        property: {
          kind: 'component-field',
          component: 'transform',
          path: ['width'],
        },
        value: 240,
      },
    );

    expect(result).toEqual({
      ok: false,
      decision: { enabled: false, reason: 'restricted-by-instance' },
    });
  });

  it('plans an allowed instance-layer property as one normalized override', () => {
    const fixture = instanceLayerFixture();

    const result = planEditIntent(
      fixture.context,
      {
        kind: 'set-property',
        target: fixture.target,
        property: {
          kind: 'component-field',
          component: 'appearance',
          path: ['opacity'],
        },
        value: 0.25,
      },
    );

    expect(result.decision).toEqual({ enabled: true });
    if (!result.ok) throw new Error('expected an edit plan');
    expect(result.plan.effectiveNode.components.appearance.opacity).toBe(0.25);
    expect(result.plan.write).toMatchObject({
      kind: 'instance-property-override',
      instanceId: fixture.instanceId,
      override: {
        layerPath: fixture.target.layerPath,
        property: {
          kind: 'component-field',
          component: 'appearance',
          path: ['opacity'],
        },
        value: { kind: 'value', value: 0.25 },
      },
      properties: [
        {
          layerPath: fixture.target.layerPath,
          value: { kind: 'value', value: 0.25 },
        },
      ],
    });
  });
});

function instanceLayerFixture() {
  const graph = createStandaloneSceneGraph();
  const layerId = componentLayerId('label');
  const set = createTestNode('frame', {
    componentSet: { defaultVariantId: 'variant', variantAxes: [] },
  });
  set.id = 'set';
  graph.addNode(set);
  const variant = createTestNode('frame', {
    componentVariant: { coordinates: {} },
  });
  variant.id = 'variant';
  graph.addNode(variant, set.id);
  const child = createTestNode('rect', {
    componentLayer: { id: layerId },
    appearance: { opacity: 1 },
  });
  child.id = 'child';
  graph.addNode(child, variant.id);
  const instance = createTestNode('frame', {
    instance: { componentSetId: set.id, variantId: variant.id },
    instanceOverrides: { properties: [] },
  });
  instance.id = 'instance';
  graph.addNode(instance);
  const components: ComponentIndexReader = {
    getComponentSet: ({ pageId, nodeId }) =>
      pageId === PAGE_ID && nodeId === set.id ? set : undefined,
    getVariant: ({ pageId, componentSetId, variantId }) =>
      pageId === PAGE_ID &&
      componentSetId === set.id &&
      variantId === variant.id
        ? variant
        : undefined,
    getVariantLayer: ({
      pageId,
      componentSetId,
      variantId,
      layerPath,
    }) =>
      pageId === PAGE_ID &&
      componentSetId === set.id &&
      variantId === variant.id &&
      layerPath.length === 1 &&
      layerPath[0] === layerId
        ? child
        : undefined,
    getInstances: () => [],
  };
  return {
    instanceId: instance.id,
    target: {
      kind: 'instance-layer',
      instanceId: instance.id,
      layerPath: [layerId],
    } as const,
    context: { pageId: PAGE_ID, graph, components },
  };
}
