import { describe, expect, it, vi } from 'vitest';
import {
  EditIntentRejectedError,
  type EditIntent,
} from '@repo/engine/operations';
import {
  componentLayerId,
  LocalScene,
  type ComponentIndexReader,
} from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { SceneLiveEditSession } from '../../src/interactions/SceneLiveEditSession';

describe('SceneLiveEditSession', () => {
  it('projects an instance-layer intent without changing its component source', async () => {
    const fixture = setup();
    const commit = vi.fn(
      async (_label: string, _intents: readonly EditIntent[]) => undefined,
    );
    const session = new SceneLiveEditSession({
      state: fixture.state,
      localScene: fixture.localScene.forOwner(Symbol('semantic-edit')),
      commit,
    });
    const intents = [fixture.opacityIntent] as const;

    session.begin();
    session.preview(intents);

    expect(
      fixture.graph.getNode(fixture.childId)?.components.appearance.opacity,
    ).toBe(1);
    expect(
      fixture.localScene.getEffectiveNode(fixture.instanceId)?.components
        .instanceOverrides?.properties,
    ).toMatchObject([
      {
        layerPath: fixture.layerTarget.layerPath,
        value: { kind: 'value', value: 0.25 },
      },
    ]);

    await session.commit('Opacity');
    expect(commit).toHaveBeenCalledWith('Opacity', intents);
    expect(fixture.localScene.isOverridden(fixture.instanceId)).toBe(false);
  });

  it('rejects the same restricted intent before preview or commit', async () => {
    const fixture = setup();
    const commit = vi.fn(async () => undefined);
    const session = new SceneLiveEditSession({
      state: fixture.state,
      localScene: fixture.localScene.forOwner(Symbol('restricted-edit')),
      commit,
    });
    session.begin();

    expect(() => session.preview([fixture.widthIntent])).toThrowError(
      EditIntentRejectedError,
    );
    expect(fixture.localScene.isEmpty()).toBe(true);
    await session.commit('Width');
    expect(commit).not.toHaveBeenCalled();
  });

  it('previews a descendant collection override on the owning instance', () => {
    const fixture = setup();
    const session = new SceneLiveEditSession({
      state: fixture.state,
      localScene: fixture.localScene.forOwner(Symbol('collection-edit')),
      commit: vi.fn(async () => undefined),
    });
    session.begin();
    session.preview([
      {
        kind: 'update-collection-item',
        target: fixture.layerTarget,
        collection: 'fills',
        itemId: 'source-fill',
        itemIndex: 0,
        changes: { opacity: 0.4 },
      },
    ]);

    expect(
      fixture.graph.getNode(fixture.childId)?.components.fills?.fills[0]
        ?.opacity,
    ).toBe(1);
    expect(
      fixture.localScene.getEffectiveNode(fixture.instanceId)?.components
        .instanceOverrides?.properties[0]?.value,
    ).toMatchObject({ kind: 'value', value: [{ opacity: 0.4 }] });
  });
});

function setup() {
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
    fills: {
      fills: [
        {
          referenceId: 'source-fill',
          paint: {
            type: 'solid',
            color: { r: 1, g: 0, b: 0, a: 1 },
          },
          opacity: 1,
          visible: true,
        },
      ],
    },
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
      pageId === 'page' && nodeId === set.id ? set : undefined,
    getVariant: ({ pageId, componentSetId, variantId }) =>
      pageId === 'page' && componentSetId === set.id && variantId === variant.id
        ? variant
        : undefined,
    getVariantLayer: ({ pageId, componentSetId, variantId, layerPath }) =>
      pageId === 'page' &&
      componentSetId === set.id &&
      variantId === variant.id &&
      layerPath.length === 1 &&
      layerPath[0] === layerId
        ? child
        : undefined,
    getInstances: () => [],
  };
  const layerTarget = {
    kind: 'instance-layer',
    instanceId: instance.id,
    layerPath: [layerId],
  } as const;
  const opacityIntent = {
    kind: 'set-property',
    target: layerTarget,
    property: {
      kind: 'component-field',
      component: 'appearance',
      path: ['opacity'],
    },
    value: 0.25,
  } as const satisfies EditIntent;
  const widthIntent = {
    kind: 'set-property',
    target: layerTarget,
    property: {
      kind: 'component-field',
      component: 'transform',
      path: ['width'],
    },
    value: 240,
  } as const satisfies EditIntent;
  return {
    graph,
    localScene: new LocalScene(graph),
    state: {
      getGraph: () => graph,
      getActivePageId: () => 'page',
      getComponentIndex: () => components,
    },
    instanceId: instance.id,
    childId: child.id,
    layerTarget,
    opacityIntent,
    widthIntent,
  };
}
