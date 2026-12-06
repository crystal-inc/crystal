import { cardDesign } from '../render-core/delta/_instanceTextDesign';
import { createTestComponentIndex } from '@repo/engine/testing';
import { createInstanceLayoutNodeProjector } from '../../src/systems/sceneGeometry/instanceTextLayoutProjection';
import { type TextLayoutMetricsProvider } from '../../src/text-metrics';
import { perCornerValue, uniformValue } from '@repo/shared';
/**
 * Corner-handle gestures operate from projected chrome geometry; there is no
 * dedicated corner-radius painter — `getPlugin('cornerRadius')` resolves to
 * undefined. `CornerRadiusInteraction` must still start (and commit) a
 * corner-radius gesture on a handle grab, by sourcing the handle geometry from
 * the engine context instead of a painter plugin.
 *
 * BUG#4: dragging a flipped node's corner handle must write the radius to the
 * STORED corner whose rounding paints at the grabbed VISUAL corner.
 */
import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import {
  componentLayerId,
  LocalScene,
  resolveSceneTarget,
  type ComponentIndexReader,
  type SceneTarget,
} from '@repo/engine/scene';
import { createNode, type CornerRadius } from '@repo/engine/nodes';
import { WorldTransformCache } from '@repo/engine/geometry';
import { planEditIntents, type EditIntent } from '@repo/engine/operations';
import type { SceneGraph } from '@repo/engine/scene';
import type { CanvasStateProvider } from '../../src/types';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import type { GesturePresence } from '../../src/core/PresenceProvider';
import { CornerRadiusInteraction } from '../../src/interactions/gestures/CornerRadiusInteraction';
import { TransformInteraction } from '../../src/interactions/gestures/TransformInteraction';
import { createStagingHarness } from '../core/arrivalStaging/_stagingHarness';
import {
  buildCornerRadiusHitHandles,
  buildResolvedCornerRadiusHitHandles,
} from '../../src/interactions/helpers/selectionHitGeometry';
import { nodeSelection, targetSelection } from '../_sceneSelection';

function setup({ flipHorizontal = false, rotation = 0 } = {}) {
  const graph = createStandaloneSceneGraph();
  // A 200×200 rect at world (0,0) — well above CORNER_RADIUS_MIN_SIZE at scale 1.
  graph.addNode({
    ...createNode('rect', {
      transform: {
        x: 0,
        y: 0,
        width: 200,
        height: 200,
        flipHorizontal,
        rotation,
      },
    }),
    id: 'a',
  });
  const selectedIds = new Set<string>(['a']);
  let localPresence: GesturePresence | null = null;
  const commits: { label: string; intents: readonly EditIntent[] }[] = [];

  const state = {
    isEditable: () => true,
    getGraph: () => graph,
    getActivePageId: () => 'page',
    getComponentIndex: () => ({
      getComponentSet: () => undefined,
      getVariant: () => undefined,
      getVariantLayer: () => undefined,
      getInstances: () => [],
    }),
    getSelection: () => nodeSelection(selectedIds),
    getViewport: () => ({ x: 0, y: 0, scale: 1 }),
    getEditingState: () => ({ nodeId: null }),
    commit: (label: string, fn: (scene: typeof graph) => void) => {
      commits.push({ label, intents: [] });
      fn(graph);
      return Promise.resolve();
    },
    commitEditIntents: (label: string, intents: readonly EditIntent[]) => {
      commits.push({ label, intents });
      for (const intent of intents) {
        if (
          intent.kind === 'set-property' &&
          intent.target.kind === 'node' &&
          intent.property.kind === 'component-field' &&
          intent.property.component === 'cornerRadius' &&
          intent.property.path[0] === 'cornerRadius'
        ) {
          graph.updateComponent(intent.target.nodeId, 'cornerRadius', {
            cornerRadius: intent.value as CornerRadius,
          });
        }
      }
      return Promise.resolve();
    },
    updateComponent: (
      id: string,
      key: string,
      patch: Record<string, unknown>,
    ) => graph.updateComponent(id, key as never, patch as never),
  } as unknown as CanvasStateProvider;

  const ctx = {
    state,
    localScene: new LocalScene(graph),
    worldTransformCache: new WorldTransformCache(),
    presence: {
      getLocalPresence: () => localPresence,
      setLocalPresence: (p: GesturePresence | null) => {
        localPresence = p;
      },
    },
    // The fork's plugin set: NO 'cornerRadius' renderer.
    getPlugin: () => undefined,
  } as unknown as SharedEngineContext;

  return {
    ctx,
    graph: graph as unknown as SceneGraph,
    getPresence: () => localPresence,
    commits,
  };
}

const RECT = { left: 0, top: 0 } as DOMRect;

function pe(type: string, screenX: number, screenY: number): PointerEvent {
  return {
    clientX: screenX,
    clientY: screenY,
    shiftKey: false,
    altKey: false,
    metaKey: false,
    ctrlKey: false,
    type,
  } as unknown as PointerEvent;
}

describe('CornerRadiusInteraction under the fork (BUG#1)', () => {
  it.each([0, 45])('hits the measured instance corner knobs at rotation %s without changing stored geometry', (rotation) => {
    const { ctx } = setup();
    const { graph, instanceIds } = cardDesign(1);
    const instanceId = instanceIds[0]!;
    graph.updateComponent(instanceId, 'transform', { rotation });
    const components = createTestComponentIndex(graph, 'page');
    const metrics: TextLayoutMetricsProvider = {
      internFont: () => 1,
      measureText: ({ revision }) => ({
        revision,
        logicalSize: { width: 120, height: 40 },
        firstLine: { blockSize: 20, baselineFromTop: 15 },
      }),
    };
    const context: SharedEngineContext = {
      ...ctx,
      state: {
        ...ctx.state,
        getGraph: () => graph,
        getComponentIndex: () => components,
        getSelection: () => nodeSelection([instanceId]),
      },
      localScene: new LocalScene(graph),
      worldTransformCache: new WorldTransformCache(),
      getTextLayoutMetricsProvider: () => metrics,
    };
    const version = graph.getVersion();
    try {
      const resolved = resolveSceneTarget({
        pageId: 'page', graph, components,
        target: { kind: 'node', nodeId: instanceId },
        projectLayoutNode: createInstanceLayoutNodeProjector(metrics),
      })!;
      expect(resolved.node.components.transform).toMatchObject({ width: 130, height: 50 });
      const handles = buildResolvedCornerRadiusHitHandles(resolved, context.state.getViewport());
      expect(handles).toHaveLength(4);
      const interaction = new CornerRadiusInteraction(context);
      for (const handle of handles)
        expect(interaction.hitDistance(handle.screenX, handle.screenY)).toBe(0);
      expect(graph.getVersion()).toBe(version);
      expect(graph.getNode(instanceId)!.components.transform).toMatchObject({ width: 30, height: 20 });
    } finally {
      graph.destroy();
    }
  });

  it('starts a gesture from projected corner-handle geometry', () => {
    const { ctx } = setup();
    const handles = buildCornerRadiusHitHandles({
      selectedIds: new Set(['a']),
      graph: ctx.state.getGraph(),
      presence: ctx.presence,
      worldTransformCache: ctx.worldTransformCache,
      viewport: ctx.state.getViewport(),
    });
    const tl = handles.find((h) => h.cornerIndex === 0)!;

    const interaction = new CornerRadiusInteraction(ctx);
    const started = interaction.onPointerDown(
      pe('pointerdown', tl.screenX, tl.screenY),
      { x: 0, y: 0 },
      RECT,
    );
    expect(started).toBe(true);
    expect(interaction.isActive).toBe(true);
    // The live preview carries the 'corner-radius' kind — written on the first
    // pointermove, when the node live-edit projection pushes the override to presence
    // (the render-core bridge dispatches set_modifier_corner off this kind).
    interaction.onPointerMove(
      pe('pointermove', 40, 40),
      { x: 40, y: 40 },
      RECT,
    );
    expect(ctx.presence.getLocalPresence()?.kind).toBe('corner-radius');
  });

  it('does not start when the grab misses every handle', () => {
    const { ctx } = setup();
    const interaction = new CornerRadiusInteraction(ctx);
    // Box center — far from any corner handle.
    const started = interaction.onPointerDown(
      pe('pointerdown', 100, 100),
      { x: 0, y: 0 },
      RECT,
    );
    expect(started).toBe(false);
    expect(interaction.isActive).toBe(false);
  });

  it('hides transform and corner handles as soon as the selected node departs', () => {
    const { ctx, graph } = setup();
    const harness = createStagingHarness(graph);
    ctx.staging = harness.staging;
    const corner = new CornerRadiusInteraction(ctx);
    const transform = new TransformInteraction(ctx);
    try {
      expect(corner.hitDistance(16, 16)).toBe(0);
      expect(transform.hitDistance(0, 0)).not.toBeNull();

      const departure = harness.staging.beginDeparture({
        pageId: 'page',
        rootIds: ['a'],
      });
      expect(corner.hitDistance(16, 16)).toBeNull();
      expect(transform.hitDistance(0, 0)).toBeNull();
      expect(
        corner.onPointerDown(pe('pointerdown', 16, 16), { x: 16, y: 16 }, RECT),
      ).toBe(false);
      expect(
        transform.onPointerDown(pe('pointerdown', 0, 0), { x: 0, y: 0 }, RECT),
      ).toBe(false);

      departure.end();
      expect(corner.hitDistance(16, 16)).toBe(0);
      expect(transform.hitDistance(0, 0)).not.toBeNull();
    } finally {
      harness.dispose();
    }
  });

  it('picks the live rounding dots while a property preview moves and resizes the rect', () => {
    const { ctx } = setup();
    const interaction = new CornerRadiusInteraction(ctx);
    expect(interaction.hitDistance(16, 16)).toBe(0);
    const owner = ctx.localScene.forOwner('property-preview');
    owner.overrideNode('a', {
      transform: { x: 100, y: 50, width: 240, height: 160, rotation: 0 },
      cornerRadius: { cornerRadius: uniformValue(32) },
    });
    try {
      expect(interaction.hitDistance(132, 82)).toBe(0);
      expect(interaction.hitDistance(16, 16)).toBeNull();
      owner.clear();
      expect(interaction.hitDistance(16, 16)).toBe(0);
      expect(interaction.hitDistance(132, 82)).toBeNull();
    } finally {
      owner.clear();
    }
  });

  it('commits a rounded corner on pointerup (drag from TL toward center)', async () => {
    const { ctx, graph, commits } = setup();
    const handles = buildCornerRadiusHitHandles({
      selectedIds: new Set(['a']),
      graph: ctx.state.getGraph(),
      presence: ctx.presence,
      worldTransformCache: ctx.worldTransformCache,
      viewport: ctx.state.getViewport(),
    });
    const tl = handles.find((h) => h.cornerIndex === 0)!;

    const interaction = new CornerRadiusInteraction(ctx);
    interaction.onPointerDown(
      pe('pointerdown', tl.screenX, tl.screenY),
      { x: 0, y: 0 },
      RECT,
    );
    // Drag inward toward the center (40,40 world ≈ screen at scale 1).
    interaction.onPointerMove(
      pe('pointermove', 40, 40),
      { x: 40, y: 40 },
      RECT,
    );
    await interaction.onPointerUp(pe('pointerup', 40, 40));

    expect(commits.some((c) => c.label === 'Corner radius')).toBe(true);
    expect(commits[0]?.intents).toEqual([
      expect.objectContaining({
        kind: 'set-property',
        target: { kind: 'node', nodeId: 'a' },
        property: {
          kind: 'component-field',
          component: 'cornerRadius',
          path: ['cornerRadius'],
        },
      }),
    ]);
    const committed = graph.getNode('a')!.components.cornerRadius?.cornerRadius;
    // A non-zero radius was written; presence cleared on commit.
    expect(committed?.kind).toBe('uniform');
    if (committed?.kind === 'uniform')
      expect(committed.value).toBeGreaterThan(0);
    expect(ctx.presence.getLocalPresence()).toBeNull();
  });
});

describe('CornerRadiusInteraction on an instance layer', () => {
  it('commits the radius as a logical-layer override without exposing transform controls', async () => {
    const graph = createStandaloneSceneGraph();
    const layerId = componentLayerId('card');
    const set = {
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 240, height: 240, rotation: 0 },
      }),
      id: 'set',
    };
    set.components.componentSet = {
      defaultVariantId: 'variant',
      variantAxes: [],
    };
    const variant = {
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
      }),
      id: 'variant',
    };
    variant.components.componentVariant = { coordinates: {} };
    const source = {
      ...createNode('rect', {
        transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
      }),
      id: 'source',
    };
    source.components.componentLayer = { id: layerId };
    const instance = {
      ...createNode('frame', {
        transform: { x: 300, y: 100, width: 200, height: 200, rotation: 0 },
      }),
      id: 'instance',
    };
    instance.components.instance = {
      componentSetId: set.id,
      variantId: variant.id,
    };
    instance.components.instanceOverrides = { properties: [] };
    graph.addNode(set);
    graph.addNode(variant, set.id);
    graph.addNode(source, variant.id);
    graph.addNode(instance);

    const components: ComponentIndexReader = {
      resolveComponentSet: ({ pageId, nodeId }) =>
        nodeId === set.id
          ? { address: { pageId, nodeId }, node: set, scene: graph }
          : undefined,
      getComponentSet: ({ nodeId }) => (nodeId === set.id ? set : undefined),
      getVariant: ({ variantId }) =>
        variantId === variant.id ? variant : undefined,
      getVariantLayer: ({ layerPath }) =>
        layerPath.length === 1 && layerPath[0] === layerId ? source : undefined,
      getInstances: () => [],
    };
    const target: SceneTarget = {
      kind: 'instance-layer',
      instanceId: instance.id,
      layerPath: [layerId],
    };
    let localPresence: GesturePresence | null = null;
    const localScene = new LocalScene(graph);
    const commits: EditIntent[][] = [];
    const state = {
      isEditable: () => true,
      getGraph: () => graph,
      getActivePageId: () => 'page',
      getComponentIndex: () => components,
      getSelection: () => targetSelection([target]),
      getViewport: () => ({ x: 0, y: 0, scale: 1 }),
      getEditingState: () => ({ nodeId: null }),
      commitEditIntents: async (
        _label: string,
        intents: readonly EditIntent[],
      ) => {
        commits.push([...intents]);
        const result = planEditIntents(
          { pageId: 'page', graph, components },
          intents,
        );
        if (!result.ok) throw new Error(result.decision.reason);
        for (const plan of result.plans) {
          if (plan.write.kind === 'instance-property-override') {
            graph.updateComponent(plan.write.instanceId, 'instanceOverrides', {
              properties: plan.write.properties,
            });
          }
        }
      },
    } as unknown as CanvasStateProvider;
    const ctx = {
      state,
      localScene,
      worldTransformCache: new WorldTransformCache(),
      presence: {
        getLocalPresence: () => localPresence,
        setLocalPresence: (next: GesturePresence | null) => {
          localPresence = next;
        },
      },
      getPlugin: () => undefined,
    } as unknown as SharedEngineContext;
    const resolved = resolveSceneTarget({
      pageId: 'page',
      graph,
      components,
      target,
    })!;
    const handles = buildResolvedCornerRadiusHitHandles(
      resolved,
      state.getViewport(),
    );
    const topLeft = handles[0]!;
    const interaction = new CornerRadiusInteraction(ctx);

    expect(
      interaction.onPointerDown(
        pe('pointerdown', topLeft.screenX, topLeft.screenY),
        { x: 0, y: 0 },
        RECT,
      ),
    ).toBe(true);
    interaction.onPointerMove(
      pe('pointermove', topLeft.screenX + 40, topLeft.screenY + 40),
      { x: 0, y: 0 },
      RECT,
    );
    await interaction.onPointerUp(pe('pointerup', 0, 0));

    expect(commits).toHaveLength(1);
    expect(commits[0]?.[0]).toMatchObject({
      kind: 'set-property',
      target,
      property: {
        kind: 'component-field',
        component: 'cornerRadius',
        path: ['cornerRadius'],
      },
    });
    const after = resolveSceneTarget({
      pageId: 'page',
      graph,
      components,
      target,
    })!;
    expect(after.node.components.cornerRadius?.cornerRadius).toMatchObject({
      kind: 'uniform',
      value: 56,
    });
  });
});

describe('CornerRadiusInteraction on a turned node', () => {
  /**
   * The gesture measures the drag along the diagonal from the GRABBED CORNER to
   * the box centre, so where it thinks that corner is decides every radius it
   * writes. Every other case in this file sits at rotation 0, where the corner
   * projection is the identity and a wrong one is invisible.
   *
   * 200×200 rect at world (0, 0), turned a quarter clockwise about its centre
   * (100, 100). R(90°) sends (u, v) to (-v, u), so box-corner 2 — local
   * (200, 200), centre-relative (100, 100) — lands at world (0, 200). The inward
   * diagonal is therefore (1, -1)/√2, and a pointer at (30, 170) sits 30√2 along
   * it:
   *
   *   projected = (30, -30) · (1, -1)/√2 = 60/√2 = 30√2
   *   radius    = projected / √2          = 30      (under the 100 clamp)
   *
   * Corner TWO, not corner zero, because the grabbed index is half of what is
   * being pinned: an anchor that always takes corner 0 would put the reference
   * at (200, 0), where the same pointer reads 170 and clamps to the 100 maximum.
   * A corner projected with the wrong sign of `sin` lands there too. Both read
   * 100; neither reads 30.
   */
  it('measures the drag from the corner the turn actually put under the pointer', async () => {
    const { ctx, graph } = setup({ rotation: 90 });
    const handles = buildCornerRadiusHitHandles({
      selectedIds: new Set(['a']),
      graph: ctx.state.getGraph(),
      presence: ctx.presence,
      worldTransformCache: ctx.worldTransformCache,
      viewport: ctx.state.getViewport(),
    });
    const grabbed = handles.find((h) => h.cornerIndex === 2)!;

    const interaction = new CornerRadiusInteraction(ctx);
    expect(
      interaction.onPointerDown(
        pe('pointerdown', grabbed.screenX, grabbed.screenY),
        { x: 0, y: 0 },
        RECT,
      ),
    ).toBe(true);
    interaction.onPointerMove(
      pe('pointermove', 30, 170),
      { x: 30, y: 170 },
      RECT,
    );
    await interaction.onPointerUp(pe('pointerup', 30, 170));

    const committed = graph.getNode('a')!.components.cornerRadius?.cornerRadius;
    expect(committed?.kind).toBe('uniform');
    if (committed?.kind !== 'uniform')
      throw new Error('expected a uniform radius');
    expect(committed.value).toBe(30);
  });
});

describe('CornerRadiusInteraction flip mapping (BUG#4 end-to-end)', () => {
  it('grabbing the VISUAL top-right of a flipped node writes the STORED top-left radius', async () => {
    const { ctx, graph } = setup({ flipHorizontal: true });
    // Start from per-corner mode so the write stays per-corner (not uniform).
    graph.updateComponent('a', 'cornerRadius', {
      cornerRadius: perCornerValue({
        topLeft: 0,
        topRight: 0,
        bottomRight: 0,
        bottomLeft: 0,
      }),
    });

    const handles = buildCornerRadiusHitHandles({
      selectedIds: new Set(['a']),
      graph: ctx.state.getGraph(),
      presence: ctx.presence,
      worldTransformCache: ctx.worldTransformCache,
      viewport: ctx.state.getViewport(),
    });
    // Box-corner index 1 = visual TOP-RIGHT (right half of the box).
    const visualTR = handles.find((h) => h.cornerIndex === 1)!;
    expect(visualTR.screenX).toBeGreaterThan(100);

    const interaction = new CornerRadiusInteraction(ctx);
    interaction.onPointerDown(
      pe('pointerdown', visualTR.screenX, visualTR.screenY),
      { x: 0, y: 0 },
      RECT,
    );
    interaction.onPointerMove(
      pe('pointermove', 160, 40),
      { x: 160, y: 40 },
      RECT,
    );
    await interaction.onPointerUp(pe('pointerup', 160, 40));

    const committed = graph.getNode('a')!.components.cornerRadius?.cornerRadius;
    expect(committed?.kind).toBe('per-corner');
    // Flipped: the visual TR maps to the STORED top-left — that's the radius
    // the fill paints at the visual top-right.
    if (committed?.kind !== 'per-corner')
      throw new Error('expected per-corner radius');
    expect(committed.values.topLeft).toBeGreaterThan(0);
    // The stored top-right value stays untouched.
    expect(committed.values.topRight).toBe(0);
  });
});
