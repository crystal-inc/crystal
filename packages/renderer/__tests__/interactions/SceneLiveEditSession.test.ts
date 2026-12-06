import { describe, expect, it, vi } from 'vitest';
import {
  createSwitchComponentIntent,
  createSetPropertyIntent,
  EditIntentRejectedError,
  planEditIntents,
  type EditIntent,
} from '@repo/engine/operations';
import {
  componentLayerId,
  LocalScene,
  nodeSceneTarget,
  type ComponentIndexReader,
} from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestNode,
  createTestComponentIndex,
} from '@repo/engine/testing';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { SceneLiveEditSession } from '../../src/interactions/SceneLiveEditSession';
import { projectPlannedEditIntents } from '../../src/interactions/projectPlannedEditIntents';
import type {
  GesturePresence,
  PresenceProvider,
} from '../../src/core/PresenceProvider';
import { getActiveAuthoredEditProjection } from '../../src/core/AuthoredEditProjection';

describe('SceneLiveEditSession', () => {
  it('derives geometry by default instead of requiring every producer to opt in', () => {
    const graph = createStandaloneSceneGraph();
    const parent = {
      ...createTestNode('frame', {
        transform: { x: 0, y: 0, width: 100, height: 20, rotation: 0 },
        children: {
          clipContent: false,
          flexLayout: {
            ...DEFAULT_FLEX_LAYOUT,
            direction: 'horizontal',
            sizing: { horizontal: 'hug', vertical: 'hug' },
            padding: { top: 0, right: 0, bottom: 0, left: 0 },
            distribution: { mode: 'packed', gap: 0 },
          },
        },
      }),
      id: 'parent',
    };
    const child = {
      ...createTestNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 20, rotation: 0 },
      }),
      id: 'child',
    };
    graph.addNode(parent);
    graph.addNode(child, parent.id);
    const scene = new LocalScene(graph);
    const edit = new SceneLiveEditSession({
      state: {
        isEditable: () => true,
        getGraph: () => graph,
        getActivePageId: () => 'page',
        getComponentIndex: () => createTestComponentIndex(graph, 'page'),
        commitEditIntents: async () => {},
      },
      preview: {
        kind: 'local-scene',
        scene: scene.forOwner(Symbol('producer')),
      },
    });
    try {
      edit.begin();
      edit.preview([
        createSetPropertyIntent(
          nodeSceneTarget(child.id),
          {
            kind: 'component-field',
            component: 'transform',
            path: ['width'],
          },
          150,
        ),
      ]);
      expect(
        scene.getEffectiveNode(parent.id)?.components.transform.width,
      ).toBe(150);
      expect(graph.getNode(parent.id)?.components.transform.width).toBe(100);
    } finally {
      edit.cancel();
      graph.destroy();
    }
  });

  it('commits semantic edits when no visual preview surface is available', async () => {
    const fixture = setup();
    const session = new SceneLiveEditSession({
      state: fixture.state,
      preview: { kind: 'none' },
    });

    session.begin();
    session.preview([fixture.opacityIntent]);
    await session.commit('Opacity');

    expect(fixture.commitEditIntents).toHaveBeenCalledWith('Opacity', [
      fixture.opacityIntent,
    ]);
  });

  it('projects an instance-layer intent without changing its component source', async () => {
    const fixture = setup();
    const session = new SceneLiveEditSession({
      state: fixture.state,
      preview: {
        kind: 'local-scene',
        scene: fixture.localScene.forOwner(Symbol('semantic-edit')),
      },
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
    expect(fixture.commitEditIntents).toHaveBeenCalledWith('Opacity', intents);
    expect(fixture.localScene.isOverridden(fixture.instanceId)).toBe(false);
  });

  it('previews both root source ids and natural size from one component switch', () => {
    const fixture = setup();
    const session = new SceneLiveEditSession({
      state: fixture.state,
      preview: {
        kind: 'local-scene',
        scene: fixture.localScene.forOwner(Symbol('component-switch')),
      },
    });

    session.begin();
    session.preview([
      createSwitchComponentIntent(
        { kind: 'node', nodeId: fixture.instanceId },
        {
          pageId: 'page',
          componentSetId: fixture.nextSetId,
          variantId: fixture.nextVariantId,
        },
      ),
    ]);

    const preview = fixture.localScene.getEffectiveNode(fixture.instanceId);
    expect(preview?.components.instance).toEqual({
      componentSetId: fixture.nextSetId,
      variantId: fixture.nextVariantId,
    });
    expect(preview?.components.transform).toMatchObject({
      width: 240,
      height: 120,
    });
    expect(
      fixture.graph.getNode(fixture.instanceId)?.components.instance,
    ).toEqual({ componentSetId: 'set', variantId: 'variant' });
  });

  it('rejects the same restricted intent before preview or commit', async () => {
    const fixture = setup();
    const session = new SceneLiveEditSession({
      state: fixture.state,
      preview: {
        kind: 'local-scene',
        scene: fixture.localScene.forOwner(Symbol('restricted-edit')),
      },
    });
    session.begin();

    expect(() => session.preview([fixture.widthIntent])).toThrowError(
      EditIntentRejectedError,
    );
    expect(fixture.localScene.isEmpty()).toBe(true);
    await session.commit('Width');
    expect(fixture.commitEditIntents).not.toHaveBeenCalled();
  });

  it('previews a descendant collection override on the owning instance', () => {
    const fixture = setup();
    const session = new SceneLiveEditSession({
      state: fixture.state,
      preview: {
        kind: 'local-scene',
        scene: fixture.localScene.forOwner(Symbol('collection-edit')),
      },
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

  it('projects semantic canvas previews through the configured presence gesture', () => {
    const fixture = setup();
    const presence = createPresence();
    const options = {
      state: fixture.state,
      preview: {
        kind: 'presence' as const,
        presence,
        gestureKind: 'corner-radius' as const,
        gestureId: 'corner-gesture',
        seedNodeIds: [fixture.childId],
      },
    };
    const session = new SceneLiveEditSession(options);

    session.begin();
    session.preview([
      {
        kind: 'set-property',
        target: { kind: 'node', nodeId: fixture.childId },
        property: {
          kind: 'component-field',
          component: 'cornerRadius',
          path: ['cornerRadius'],
        },
        value: { kind: 'uniform', value: 12 },
      },
    ]);

    expect(presence.getLocalPresence()).toMatchObject({
      gestureId: 'corner-gesture',
      kind: 'corner-radius',
      nodeIds: [fixture.childId],
    });
    expect(
      presence.getLocalPresence()?.overrides.get(fixture.childId)?.cornerRadius
        ?.cornerRadius,
    ).toEqual({ kind: 'uniform', value: 12 });
    expect(
      getActiveAuthoredEditProjection(presence)?.overrides.get(fixture.childId)
        ?.cornerRadius?.cornerRadius,
    ).toEqual({ kind: 'uniform', value: 12 });
    expect(fixture.localScene.isEmpty()).toBe(true);

    session.cancel();
    expect(presence.getLocalPresence()).toBeNull();
    expect(getActiveAuthoredEditProjection(presence)).toBeNull();
  });

  it('creates and clears an optional counter-axis gap without invalid JSON', () => {
    const fixture = setup();
    const session = new SceneLiveEditSession({
      state: fixture.state,
      preview: {
        kind: 'local-scene',
        scene: fixture.localScene.forOwner(Symbol('counter-axis-edit')),
      },
    });

    session.begin();
    session.preview([
      {
        kind: 'set-property',
        target: { kind: 'node', nodeId: fixture.flexContainerId },
        property: {
          kind: 'component-field',
          component: 'children',
          path: ['flexLayout', 'counterAxis', 'gap'],
        },
        value: 12,
      },
    ]);

    const preview = fixture.localScene.getEffectiveNode(
      fixture.flexContainerId,
    );
    expect(preview?.components.children?.flexLayout?.counterAxis).toEqual({
      mode: 'auto',
      gap: 12,
    });
    expect(() => JSON.stringify(preview?.components)).not.toThrow();
    expect(
      fixture.graph.getNode(fixture.flexContainerId)?.components.children
        ?.flexLayout?.counterAxis?.gap,
    ).toBeUndefined();
    session.cancel();
    expect(fixture.localScene.isEmpty()).toBe(true);

    fixture.graph.updateComponent(fixture.flexContainerId, 'children', {
      flexLayout: {
        ...DEFAULT_FLEX_LAYOUT,
        counterAxis: { mode: 'auto', gap: 12 },
      },
    });
    const result = planEditIntents(
      {
        pageId: 'page',
        graph: fixture.graph,
        components: fixture.components,
      },
      [
        {
          kind: 'set-property',
          target: { kind: 'node', nodeId: fixture.flexContainerId },
          property: {
            kind: 'component-field',
            component: 'children',
            path: ['flexLayout', 'counterAxis', 'gap'],
          },
          value: undefined,
        },
      ],
    );
    if (!result.ok) throw new Error('expected edit plans');

    const counterAxis = projectPlannedEditIntents(result.plans).get(
      fixture.flexContainerId,
    )?.children?.flexLayout?.counterAxis;
    expect(counterAxis).toEqual({ mode: 'auto' });
    expect(counterAxis).not.toHaveProperty('gap');
  });
});

function createPresence(): PresenceProvider {
  let local: GesturePresence | null = null;
  return {
    getLocalPresence: () => local,
    setLocalPresence: (next) => {
      local = next;
    },
    getRemotePresences: () => new Map(),
    subscribe: () => () => {},
    setLocalKey: () => {},
    setSharedKey: () => {},
    getKeyedPresences: () => new Map(),
    subscribeKeyed: () => () => {},
  };
}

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
    transform: { x: 0, y: 0, width: 100, height: 60, rotation: 0 },
  });
  variant.id = 'variant';
  graph.addNode(variant, set.id);
  const nextSet = createTestNode('frame', {
    componentSet: { defaultVariantId: 'next-variant', variantAxes: [] },
  });
  nextSet.id = 'next-set';
  graph.addNode(nextSet);
  const nextVariant = createTestNode('frame', {
    componentVariant: { coordinates: {} },
    transform: { x: 0, y: 0, width: 240, height: 120, rotation: 0 },
  });
  nextVariant.id = 'next-variant';
  graph.addNode(nextVariant, nextSet.id);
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
  const flexContainer = createTestNode('frame', {
    children: { flexLayout: DEFAULT_FLEX_LAYOUT },
  });
  flexContainer.id = 'flex-container';
  graph.addNode(flexContainer);
  const instance = createTestNode('frame', {
    instance: { componentSetId: set.id, variantId: variant.id },
    transform: { x: 0, y: 0, width: 100, height: 60, rotation: 0 },
    instanceOverrides: { properties: [] },
  });
  instance.id = 'instance';
  graph.addNode(instance);
  const components: ComponentIndexReader = {
    resolveComponentSet: ({ pageId, nodeId }) =>
      pageId === 'page' && (nodeId === set.id || nodeId === nextSet.id)
        ? {
            address: { pageId, nodeId },
            node: nodeId === set.id ? set : nextSet,
            scene: graph,
          }
        : undefined,
    getComponentSet: ({ pageId, nodeId }) =>
      pageId === 'page'
        ? nodeId === set.id
          ? set
          : nodeId === nextSet.id
            ? nextSet
            : undefined
        : undefined,
    getVariant: ({ pageId, componentSetId, variantId }) =>
      pageId === 'page'
        ? componentSetId === set.id && variantId === variant.id
          ? variant
          : componentSetId === nextSet.id && variantId === nextVariant.id
            ? nextVariant
            : undefined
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
  const commitEditIntents = vi.fn(
    async (_label: string, _intents: readonly EditIntent[]) => undefined,
  );
  return {
    graph,
    localScene: new LocalScene(graph),
    state: {
      isEditable: () => true,
      getGraph: () => graph,
      getActivePageId: () => 'page',
      getComponentIndex: () => components,
      commitEditIntents,
    },
    components,
    commitEditIntents,
    instanceId: instance.id,
    childId: child.id,
    flexContainerId: flexContainer.id,
    layerTarget,
    opacityIntent,
    widthIntent,
    nextSetId: nextSet.id,
    nextVariantId: nextVariant.id,
  };
}
