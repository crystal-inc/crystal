/**
 * TransformInteraction — the RESIZE gesture, driven end-to-end through the
 * selection-scope pipeline.
 *
 * Two things change here and both are user-visible.
 *
 * 1. A resize is one matrix per SCOPE, composed onto that scope's members. A
 *    selection under one parent still behaves as one box; a selection reaching
 *    into two frames now grows each of them from its own anchor instead of being
 *    laid out again inside a shared world hull.
 *
 * 2. A container reflows its constrained children by ITS OWN size change,
 *    whether it was dragged alone or as part of a selection. Whether a child
 *    moves is a property of the parent and the child, never of how many things
 *    happen to be selected.
 *
 * Everything asserts the COMMITTED graph after `onPointerUp`, in each member's
 * own PARENT-LOCAL space, and the gesture is always entered by grabbing the
 * handle the selection chrome actually advertises — never a coordinate the test
 * guessed — so the box the handles ride and the box the resize measures are
 * compared rather than assumed equal.
 *
 * PRECISION. A rect's transform write policy snaps `x`/`y`/`width`/`height` to
 * whole pixels, so a committed box meets a hand-derived value to within half a
 * pixel. `skew` and `rotation` are never rounded and are asserted tightly.
 */
import { describe, it, expect, vi } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import type { EditIntent } from '@repo/engine/operations';
import { LocalScene } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
  type FlexItemLayout,
} from '@repo/engine/layout';
import {
  IDENTITY_AFFINE,
  SpatialIndex,
  WorldTransformCache,
  concatAffine,
  decomposeAffine,
  getNodeWorldCorners,
  getParentWorldOffset,
  getRotatedCornersWorld,
  getWorldTransform,
  mapAffinePoint,
  nodeWorldAffine,
  transformAffine,
  wrapSignedDegrees,
  type HandlePosition,
  type Point,
} from '@repo/engine/geometry';
import type { ConstraintsComponent } from '@repo/engine/nodes';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import type { GesturePresence } from '../../src/core/PresenceProvider';
import { TransformInteraction } from '../../src/interactions/gestures/TransformInteraction';
import {
  projectAuthoredEditNode,
  getEffectiveWorldCorners,
  getEffectiveWorldTransform,
} from '../../src/core/effectiveTransform';
import { buildSelectionHitGeometry } from '../../src/interactions/helpers/selectionHitGeometry';
import { nodeSelection } from '../_sceneSelection';
import {
  applyEditIntentsToGraph,
  testCanvasStateProvider,
} from './_testCanvasStateProvider';
import { selectionBoxPlacement } from '../../src/interactions/selectionBoxPlacement';
import { createPresenceModifierBridge } from '../../src/render-core/preview/PresenceModifierBridge';
import { selectionScopeBoxes } from '../../src/rendering/helpers/selectionScopeBoxes';
import { KeyboardEmitter } from '../../src/core/KeyboardEmitter';
import { InteractionLayer } from '../../src/interactions/InteractionLayer';
import { InteractionTaskScope } from '../../src/interactions/InteractionTaskScope';
import { SelectionHandler } from '../../src/interactions/handlers/SelectionHandler';
import { reconcileSpatialIndex } from '../../src/systems/SpatialIndexSystem';

// ── Scaffolding ─────────────────────────────────────────────────────────────

const RECT = { left: 0, top: 0 } as DOMRect;
/** Viewport identity — screen coordinates ARE world coordinates in these tests. */
const VIEWPORT = { x: 0, y: 0, scale: 1 };

type Graph = ReturnType<typeof createStandaloneSceneGraph>;

function ptr(
  type: string,
  x: number,
  y: number,
  modifiers: Partial<
    Pick<PointerEvent, 'shiftKey' | 'altKey' | 'metaKey' | 'ctrlKey' | 'detail'>
  > = {},
): PointerEvent {
  return {
    clientX: x,
    clientY: y,
    shiftKey: modifiers.shiftKey ?? false,
    altKey: modifiers.altKey ?? false,
    metaKey: modifiers.metaKey ?? false,
    ctrlKey: modifiers.ctrlKey ?? false,
    detail: modifiers.detail ?? 1,
    type,
  } as unknown as PointerEvent;
}

function makeCtx(graph: Graph, selectedIds: Set<string>) {
  let lastPresence: unknown = null;
  const commits: string[] = [];

  const state = testCanvasStateProvider(graph, {
    getGraph: () => graph,
    getSelection: () => nodeSelection(selectedIds),
    getViewport: () => VIEWPORT,
    getEditingState: () => ({ nodeId: null }),
    commit: async (
      label: string,
      fn: (scene: Graph) => void,
    ): Promise<void> => {
      commits.push(label);
      fn(graph);
    },
    commitEphemeral: (write: () => void) => write(),
    commitEditIntents: async (
      label: string,
      intents: readonly EditIntent[],
    ): Promise<void> => {
      commits.push(label);
      applyEditIntentsToGraph(graph, intents);
    },
  });

  const presence = {
    getLocalPresence: () => lastPresence,
    setLocalPresence: (p: unknown) => {
      lastPresence = p;
    },
  };

  const ctx = {
    state,
    localScene: new LocalScene(graph),
    keyboard: { onKeydown: () => () => {}, onKeyup: () => () => {} },
    worldTransformCache: new WorldTransformCache(),
    presence,
    requestRender: () => {},
    getPlugin: (name: string) =>
      name === 'snap'
        ? { setGuides: vi.fn(), clearGuides: vi.fn() }
        : undefined,
  } as unknown as SharedEngineContext;

  return { ctx, presence, commits };
}

interface RectSpec {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly rotation?: number;
  readonly skew?: number;
  readonly constraints?: ConstraintsComponent;
  readonly layoutChild?: FlexItemLayout;
}

function addRect(graph: Graph, spec: RectSpec, parentId?: string): void {
  graph.addNode(
    {
      ...createNode('rect', {
        transform: {
          x: spec.x,
          y: spec.y,
          width: spec.width,
          height: spec.height,
          rotation: spec.rotation ?? 0,
          skew: spec.skew ?? 0,
        },
      }),
      id: spec.id,
    },
    parentId,
  );
  if (spec.layoutChild)
    graph.updateComponent(spec.id, 'layoutChild', spec.layoutChild);
  if (spec.constraints)
    graph.updateComponent(spec.id, 'constraints', spec.constraints);
}

function addFrame(
  graph: Graph,
  id: string,
  box: { x: number; y: number; width: number; height: number },
  parentId?: string,
): void {
  graph.addNode(
    {
      ...createNode('frame', { transform: { ...box, rotation: 0 } }),
      id,
    },
    parentId,
  );
}

function addAutoLayoutFrame(
  graph: Graph,
  id: string,
  box: { x: number; y: number; width: number; height: number },
): void {
  addFrame(graph, id, box);
  graph.updateComponent(id, 'children', {
    flexLayout: {
      ...DEFAULT_FLEX_LAYOUT,
      sizing: { horizontal: 'fixed', vertical: 'fixed' },
    },
  });
}

/**
 * The world point of the handle the selection chrome ADVERTISES.
 *
 * Entering the gesture through this is the whole point: for a lone element the
 * chrome puts the handles on its own turned box, for a selection it puts them on
 * the axis-aligned hull, and a test that computed a grab point itself could not
 * tell whether the resize measures the same box the user grabbed.
 */
function handlePoint(
  graph: Graph,
  ctx: SharedEngineContext,
  selectedIds: Set<string>,
  position: HandlePosition,
): Point {
  const geometry = buildSelectionHitGeometry({
    selectedIds,
    graph,
    presence: ctx.presence,
    worldTransformCache: ctx.worldTransformCache,
    viewport: VIEWPORT,
    editingNodeId: null,
    hoveredId: null,
  });
  const handle = geometry.handles.find((h) => h.position === position);
  if (!handle) throw new Error(`selection advertises no ${position} handle`);
  return { x: handle.screenX, y: handle.screenY };
}

/** Every world point at which the selection advertises `position` — one per
 *  scope box, in scope order. */
function eachHandlePoint(
  graph: Graph,
  ctx: SharedEngineContext,
  selectedIds: Set<string>,
  position: HandlePosition,
): Point[] {
  const geometry = buildSelectionHitGeometry({
    selectedIds,
    graph,
    presence: ctx.presence,
    worldTransformCache: ctx.worldTransformCache,
    viewport: VIEWPORT,
    editingNodeId: null,
    hoveredId: null,
  });
  return geometry.handles
    .filter((h) => h.position === position)
    .map((h) => ({ x: h.screenX, y: h.screenY }));
}

/** Grab `position` and drag it by `delta`, then release. */
async function resize(
  graph: Graph,
  ctx: SharedEngineContext,
  selectedIds: Set<string>,
  position: HandlePosition,
  delta: Point,
): Promise<void> {
  const grab = handlePoint(graph, ctx, selectedIds, position);
  const interaction = new TransformInteraction(ctx);
  expect(
    interaction.onPointerDown(ptr('pointerdown', grab.x, grab.y), grab, RECT),
  ).toBe(true);
  const target = { x: grab.x + delta.x, y: grab.y + delta.y };
  interaction.onPointerMove(
    ptr('pointermove', target.x, target.y),
    target,
    RECT,
  );
  await interaction.onPointerUp(ptr('pointerup', target.x, target.y));
}

function expectPointClose(
  received: { x: number; y: number },
  expected: { x: number; y: number },
  tolerance = 1,
): void {
  expect(Math.abs(received.x - expected.x)).toBeLessThanOrEqual(tolerance);
  expect(Math.abs(received.y - expected.y)).toBeLessThanOrEqual(tolerance);
}

const transformOf = (graph: Graph, id: string) =>
  graph.getNode(id)!.components.transform;

function expectCornersClose(
  received: readonly Point[],
  expected: readonly Point[],
  digits = 7,
): void {
  expect(received).toHaveLength(4);
  expect(expected).toHaveLength(4);
  for (let index = 0; index < 4; index++) {
    expect(received[index]!.x).toBeCloseTo(expected[index]!.x, digits);
    expect(received[index]!.y).toBeCloseTo(expected[index]!.y, digits);
  }
}

function cornersForLocalTransform(
  graph: Graph,
  parentId: string | null,
  transform: ReturnType<typeof transformOf>,
): readonly Point[] {
  const world = concatAffine(
    parentId
      ? nodeWorldAffine(graph, parentId)
      : transformAffine({
          x: 0,
          y: 0,
          width: 0,
          height: 0,
          rotation: 0,
        }),
    transformAffine(transform),
  );
  return [
    { x: 0, y: 0 },
    { x: transform.width, y: 0 },
    { x: transform.width, y: transform.height },
    { x: 0, y: transform.height },
  ].map((corner) => mapAffinePoint(world, corner));
}

function presenceBodyCorners(
  graph: Graph,
  id: string,
  presence: GesturePresence,
  committedLocal: ReturnType<typeof transformOf>,
  committedWorld: ReturnType<WorldTransformCache['get']>,
): readonly Point[] {
  let box:
    | {
        x: number;
        y: number;
        width: number;
        height: number;
        rotation: number;
        skew: number;
        flipHorizontal: boolean;
      }
    | undefined;
  const sink = {
    setModifier: () => {},
    setModifierBox: (
      _internedId: number,
      x: number,
      y: number,
      width: number,
      height: number,
      rotation: number,
      skew: number,
      flipHorizontal: boolean,
    ) => {
      box = { x, y, width, height, rotation, skew, flipHorizontal };
    },
    setModifierCorner: () => {},
    cleanModifiers: () => {},
  };
  const parentOffset = getParentWorldOffset(graph, graph.getNode(id)!.parentId);
  const committedWorldResolver = () => committedWorld;
  const bridge = createPresenceModifierBridge(
    sink,
    (candidate: string) => (candidate === id ? 1 : undefined),
    (candidate: string) =>
      candidate === id
        ? {
            ...committedLocal,
            skew: committedLocal.skew ?? 0,
            flipHorizontal: committedLocal.flipHorizontal ?? false,
          }
        : undefined,
    () => parentOffset,
    committedWorldResolver,
  );
  bridge.apply(presence);
  if (!box) throw new Error(`no body box dispatched for ${id}`);
  return cornersForLocalTransform(graph, graph.getNode(id)!.parentId, {
    ...box,
    width: box.width,
    height: box.height,
  });
}

type PresenceBodyBox = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly rotation: number;
  readonly skew: number;
  readonly flipHorizontal: boolean;
};

function presenceBodyBoxes(
  graph: Graph,
  ids: readonly string[],
  presence: GesturePresence,
): ReadonlyMap<string, PresenceBodyBox> {
  const internedIds = new Map(ids.map((id, index) => [id, index + 1] as const));
  const idsByInterned = new Map(
    [...internedIds].map(([id, interned]) => [interned, id] as const),
  );
  const boxes = new Map<string, PresenceBodyBox>();
  const worldTransformCache = new WorldTransformCache();
  const bridge = createPresenceModifierBridge(
    {
      setModifier: () => {},
      setModifierBox: (
        internedId,
        x,
        y,
        width,
        height,
        rotation,
        skew,
        flipHorizontal,
      ) => {
        const id = idsByInterned.get(internedId);
        if (!id) throw new Error(`unknown interned id ${internedId}`);
        boxes.set(id, { x, y, width, height, rotation, skew, flipHorizontal });
      },
      setModifierCorner: () => {},
      cleanModifiers: () => {},
    },
    (id) => internedIds.get(id),
    (id) => {
      const local = graph.getNode(id)?.components.transform;
      return local
        ? {
            ...local,
            skew: local.skew ?? 0,
            flipHorizontal: local.flipHorizontal ?? false,
          }
        : undefined;
    },
    (id) => getParentWorldOffset(graph, graph.getNode(id)?.parentId ?? null),
    (id) =>
      graph.getNode(id) ? worldTransformCache.get(graph, id) : undefined,
    (id) => getParentWorldOffset(graph, graph.getNode(id)?.parentId ?? null),
  );
  bridge.apply(presence);
  return boxes;
}

function presenceBodyWorldAffine(
  graph: Graph,
  id: string,
  boxes: ReadonlyMap<string, PresenceBodyBox>,
  cache = new Map<string, ReturnType<typeof transformAffine>>(),
): ReturnType<typeof transformAffine> {
  const cached = cache.get(id);
  if (cached) return cached;
  const node = graph.getNode(id);
  if (!node) return IDENTITY_AFFINE;
  const parentWorld = node.parentId
    ? presenceBodyWorldAffine(graph, node.parentId, boxes, cache)
    : IDENTITY_AFFINE;
  const world = concatAffine(
    parentWorld,
    transformAffine(boxes.get(id) ?? node.components.transform),
  );
  cache.set(id, world);
  return world;
}

function cornersFromBodyBox(
  graph: Graph,
  id: string,
  boxes: ReadonlyMap<string, PresenceBodyBox>,
): readonly Point[] {
  const local = boxes.get(id) ?? graph.getNode(id)!.components.transform;
  const world = presenceBodyWorldAffine(graph, id, boxes);
  return [
    { x: 0, y: 0 },
    { x: local.width, y: 0 },
    { x: local.width, y: local.height },
    { x: 0, y: local.height },
  ].map((corner) => mapAffinePoint(world, corner));
}

function selectionCorners(
  graph: Graph,
  ctx: SharedEngineContext,
  id: string,
): { readonly corners: readonly Point[]; readonly fixedAnchor: Point } {
  const entry = selectionScopeBoxes({
    selectedIds: new Set([id]),
    graph,
    presence: ctx.presence,
    worldTransformCache: ctx.worldTransformCache,
  })[0];
  if (!entry) throw new Error(`no selection box published for ${id}`);
  const placement = selectionBoxPlacement(entry);
  if (!placement) throw new Error(`no selection placement published for ${id}`);
  const corners = getRotatedCornersWorld(
    entry.box.x,
    entry.box.y,
    entry.box.width,
    entry.box.height,
    entry.box.rotation,
    entry.box.skew,
  );
  const fixedAnchor = mapAffinePoint(
    entry.scope.parentWorld,
    mapAffinePoint(placement.box.boxToParent, {
      x: 0,
      y: placement.box.height / 2,
    }),
  );
  return { corners, fixedAnchor };
}

describe('TransformInteraction resize — auto-fitting parent paint', () => {
  it('resizes the Component Set background together with its wrapper before release', async () => {
    const graph = createStandaloneSceneGraph();
    const set = createNode('frame', {
      transform: { x: 100, y: 200, width: 320, height: 140, rotation: 0 },
      componentSet: { defaultVariantId: 'first', variantAxes: [] },
    });
    set.id = 'set';
    graph.addNode(set);
    for (const [id, x] of [
      ['first', 20],
      ['second', 200],
    ] as const) {
      const variant = createNode('frame', {
        transform: { x, y: 20, width: 100, height: 100, rotation: 0 },
        componentVariant: { coordinates: {} },
      });
      variant.id = id;
      graph.addNode(variant, set.id);
    }
    const selectedIds = new Set(['second']);
    const { ctx, presence } = makeCtx(graph, selectedIds);
    const grab = handlePoint(graph, ctx, selectedIds, 'e');
    const interaction = new TransformInteraction(ctx);
    expect(
      interaction.onPointerDown(ptr('pointerdown', grab.x, grab.y), grab, RECT),
    ).toBe(true);
    const target = { x: grab.x + 80, y: grab.y };
    try {
      interaction.onPointerMove(
        ptr('pointermove', target.x, target.y),
        target,
        RECT,
      );
      const live = presence.getLocalPresence() as GesturePresence;
      const boxes = presenceBodyBoxes(graph, ['set', 'first', 'second'], live);
      const body =
        boxes.get('set') ?? graph.getNode('set')!.components.transform;
      expect(body.width).toBe(400);
      expect(body.height).toBe(140);
      expect(graph.getNode('set')!.components.transform.width).toBe(320);
      await interaction.onPointerUp(ptr('pointerup', target.x, target.y));
      expect(graph.getNode('set')!.components.transform.width).toBe(400);
      expect(presence.getLocalPresence()).toBeNull();
    } finally {
      await interaction.onPointerUp(ptr('pointercancel', target.x, target.y));
      graph.destroy();
    }
  });
});

describe('TransformInteraction resize — parent-owned fill axes', () => {
  it.each([
    [
      'primary',
      'e',
      { sizing: { horizontal: 'fill', vertical: 'fixed' } },
      'width',
    ],
    [
      'cross',
      's',
      { sizing: { horizontal: 'fixed', vertical: 'fill' } },
      'height',
    ],
  ] satisfies readonly [
    string,
    HandlePosition,
    Pick<FlexItemLayout, 'sizing'>,
    'width' | 'height',
  ][])(
    'switches a manually resized horizontal %s Fill axis to Fixed atomically',
    async (_axis, handle, sizing, field) => {
      const graph = createStandaloneSceneGraph();
      addAutoLayoutFrame(graph, 'parent', {
        x: 0,
        y: 0,
        width: 400,
        height: 400,
      });
      addRect(
        graph,
        {
          id: 'child',
          x: 0,
          y: 0,
          width: 100,
          height: 100,
          layoutChild: { ...DEFAULT_FLEX_ITEM_LAYOUT, ...sizing },
        },
        'parent',
      );
      const selectedIds = new Set(['child']);
      const { ctx, commits } = makeCtx(graph, selectedIds);

      await resize(
        graph,
        ctx,
        selectedIds,
        handle,
        handle === 'e' ? { x: 80, y: 0 } : { x: 0, y: 80 },
      );

      expect(transformOf(graph, 'child')[field]).toBe(180);
      expect(graph.getNode('child')?.components.layoutChild).toMatchObject({
        sizing: {
          ...sizing.sizing,
          [field === 'width' ? 'horizontal' : 'vertical']: 'fixed',
        },
      });
      expect(commits).toEqual(['Resize']);
    },
  );

  it.each([
    ['minimum', 150, -100, 120],
    ['maximum', 150, 300, 160],
  ] as const)(
    'settles a Fill child at its %s during the same resize commit',
    async (_bound, startWidth, deltaX, expectedWidth) => {
      const graph = createStandaloneSceneGraph();
      addAutoLayoutFrame(graph, 'parent', {
        x: 0,
        y: 0,
        width: 400,
        height: 400,
      });
      addRect(
        graph,
        {
          id: 'child',
          x: 0,
          y: 0,
          width: startWidth,
          height: 100,
          layoutChild: {
            ...DEFAULT_FLEX_ITEM_LAYOUT,
            sizing: { horizontal: 'fill', vertical: 'fixed' },
            bounds: {
              horizontal: { min: 120, max: 160 },
              vertical: {},
            },
          },
        },
        'parent',
      );
      const selectedIds = new Set(['child']);
      const { ctx, commits } = makeCtx(graph, selectedIds);

      await resize(graph, ctx, selectedIds, 'e', { x: deltaX, y: 0 });

      expect(transformOf(graph, 'child').width).toBe(expectedWidth);
      expect(
        graph.getNode('child')?.components.layoutChild?.sizing.horizontal,
      ).toBe('fixed');
      expect(commits).toEqual(['Resize']);
    },
  );
});

describe('TransformInteraction resize — Hug parent transitions', () => {
  it('makes a dragged Hug axis Fixed in the current contract', async () => {
    const graph = createStandaloneSceneGraph();
    addAutoLayoutFrame(graph, 'parent', {
      x: 0,
      y: 0,
      width: 200,
      height: 100,
    });
    const parent = graph.getNode('parent')!;
    graph.updateComponent('parent', 'children', {
      flexLayout: {
        ...parent.components.children!.flexLayout!,
        sizing: {
          ...parent.components.children!.flexLayout!.sizing,
          horizontal: 'hug',
        },
      },
    });
    const selectedIds = new Set(['parent']);
    const { ctx, commits } = makeCtx(graph, selectedIds);

    await resize(graph, ctx, selectedIds, 'e', { x: 80, y: 0 });

    expect(transformOf(graph, 'parent').width).toBe(280);
    expect(
      graph.getNode('parent')?.components.children?.flexLayout?.sizing
        .horizontal,
    ).toBe('fixed');
    expect(commits).toEqual(['Resize']);
  });

  it('returns a fixed axis to Hug on a double-clicked edge in one commit', async () => {
    const graph = createStandaloneSceneGraph();
    addAutoLayoutFrame(graph, 'parent', {
      x: 0,
      y: 0,
      width: 200,
      height: 100,
    });
    const parent = graph.getNode('parent')!;
    graph.updateComponent('parent', 'children', {
      flexLayout: {
        ...parent.components.children!.flexLayout!,
        sizing: {
          ...parent.components.children!.flexLayout!.sizing,
          horizontal: 'fixed',
        },
        distribution: { mode: 'between', gap: 0 },
      },
    });
    addRect(
      graph,
      {
        id: 'child',
        x: 0,
        y: 0,
        width: 100,
        height: 20,
        layoutChild: {
          ...DEFAULT_FLEX_ITEM_LAYOUT,
          sizing: { horizontal: 'fill', vertical: 'fixed' },
        },
      },
      'parent',
    );
    const selectedIds = new Set(['parent']);
    const { ctx, commits } = makeCtx(graph, selectedIds);
    const grab = handlePoint(graph, ctx, selectedIds, 'e');
    const interaction = new TransformInteraction(ctx);

    expect(
      interaction.onPointerDown(
        ptr('pointerdown', grab.x, grab.y, { detail: 2 }),
        grab,
        RECT,
      ),
    ).toBe(true);
    await Promise.resolve();

    expect(transformOf(graph, 'parent').width).toBe(200);
    expect(
      graph.getNode('parent')?.components.children?.flexLayout?.sizing
        .horizontal,
    ).toBe('hug');
    expect(
      graph.getNode('parent')?.components.children?.flexLayout?.distribution
        .mode,
    ).toBe('packed');
    expect(
      graph.getNode('child')?.components.layoutChild?.sizing.horizontal,
    ).toBe('fixed');
    expect(commits).toEqual(['Resize to Hug']);
  });

  it('keeps a cross-axis Fill child when a fixed sibling gives Hug its extent', async () => {
    const graph = createStandaloneSceneGraph();
    addAutoLayoutFrame(graph, 'parent', {
      x: 0,
      y: 0,
      width: 200,
      height: 100,
    });
    addRect(
      graph,
      {
        id: 'a',
        x: 0,
        y: 0,
        width: 40,
        height: 100,
        layoutChild: {
          ...DEFAULT_FLEX_ITEM_LAYOUT,
          sizing: { horizontal: 'fixed', vertical: 'fill' },
        },
      },
      'parent',
    );
    addRect(graph, { id: 'b', x: 40, y: 0, width: 40, height: 50 }, 'parent');
    const selectedIds = new Set(['parent']);
    const { ctx, commits } = makeCtx(graph, selectedIds);
    const grab = handlePoint(graph, ctx, selectedIds, 's');
    const interaction = new TransformInteraction(ctx);

    expect(
      interaction.onPointerDown(
        ptr('pointerdown', grab.x, grab.y, { detail: 2 }),
        grab,
        RECT,
      ),
    ).toBe(true);
    await Promise.resolve();

    expect(
      graph.getNode('parent')?.components.children?.flexLayout?.sizing.vertical,
    ).toBe('hug');
    expect(graph.getNode('a')?.components.layoutChild?.sizing.vertical).toBe(
      'fill',
    );
    expect(commits).toEqual(['Resize to Hug']);
  });

  it('recognizes two completed edge clicks when PointerEvent.detail never increments', async () => {
    const graph = createStandaloneSceneGraph();
    addAutoLayoutFrame(graph, 'parent', {
      x: 0,
      y: 0,
      width: 200,
      height: 100,
    });
    const selectedIds = new Set(['parent']);
    const { ctx, commits } = makeCtx(graph, selectedIds);
    const grab = handlePoint(graph, ctx, selectedIds, 'e');
    const interaction = new TransformInteraction(ctx);

    expect(
      interaction.onPointerDown(
        ptr('pointerdown', grab.x, grab.y, { detail: 1 }),
        grab,
        RECT,
      ),
    ).toBe(true);
    await interaction.onPointerUp(
      ptr('pointerup', grab.x, grab.y, { detail: 1 }),
    );

    expect(
      interaction.onPointerDown(
        ptr('pointerdown', grab.x, grab.y, { detail: 1 }),
        grab,
        RECT,
      ),
    ).toBe(true);
    await Promise.resolve();

    expect(
      graph.getNode('parent')?.components.children?.flexLayout?.sizing
        .horizontal,
    ).toBe('hug');
    expect(commits).toEqual(['Resize to Hug']);
  });
});

/** A Fixed × Fixed auto-layout parent with the default 10px padding and gap. */
function addPaddedAutoLayoutFrame(
  graph: Graph,
  id: string,
  box: { x: number; y: number; width: number; height: number },
  sizing: { horizontal: 'fixed' | 'hug'; vertical: 'fixed' | 'hug' } = {
    horizontal: 'fixed',
    vertical: 'fixed',
  },
): void {
  addFrame(graph, id, box);
  graph.updateComponent(id, 'children', {
    flexLayout: { ...DEFAULT_FLEX_LAYOUT, sizing },
  });
}

/** Press a handle as the second click of a double-click. */
async function doubleClickHandle(
  graph: Graph,
  ctx: SharedEngineContext,
  selectedIds: Set<string>,
  position: HandlePosition,
  altKey = false,
): Promise<boolean> {
  const grab = handlePoint(graph, ctx, selectedIds, position);
  const consumed = new TransformInteraction(ctx).onPointerDown(
    ptr('pointerdown', grab.x, grab.y, { detail: 2, altKey }),
    grab,
    RECT,
  );
  await Promise.resolve();
  return consumed;
}

const itemSizingOf = (graph: Graph, id: string) =>
  graph.getNode(id)?.components.layoutChild?.sizing;
const containerSizingOf = (graph: Graph, id: string) =>
  graph.getNode(id)?.components.children?.flexLayout?.sizing;

describe('TransformInteraction resize — a child resized to its full available space fills', () => {
  it('turns the counter axis to Fill when the drag lands near the parent content height', async () => {
    const graph = createStandaloneSceneGraph();
    addPaddedAutoLayoutFrame(graph, 'parent', {
      x: 0,
      y: 0,
      width: 400,
      height: 200,
    });
    addRect(
      graph,
      { id: 'child', x: 10, y: 10, width: 100, height: 50 },
      'parent',
    );
    const selectedIds = new Set(['child']);
    const { ctx, commits } = makeCtx(graph, selectedIds);

    // 50 + 127 = 177 lands within the snap threshold of 200 − 2 × 10 = 180.
    await resize(graph, ctx, selectedIds, 's', { x: 0, y: 127 });

    expect(transformOf(graph, 'child').height).toBe(180);
    expect(itemSizingOf(graph, 'child')).toEqual({
      horizontal: 'fixed',
      vertical: 'fill',
    });
    expect(commits).toEqual(['Resize']);
  });

  it('turns the main axis to Fill at the space the siblings and gaps leave', async () => {
    const graph = createStandaloneSceneGraph();
    addPaddedAutoLayoutFrame(graph, 'parent', {
      x: 0,
      y: 0,
      width: 400,
      height: 200,
    });
    addRect(graph, { id: 'a', x: 10, y: 10, width: 100, height: 50 }, 'parent');
    addRect(graph, { id: 'b', x: 120, y: 10, width: 50, height: 50 }, 'parent');
    const selectedIds = new Set(['a']);
    const { ctx, commits } = makeCtx(graph, selectedIds);

    // 400 − 20 padding − 50 sibling − 10 gap = 320; 100 + 222 = 322.
    await resize(graph, ctx, selectedIds, 'e', { x: 222, y: 0 });

    expect(transformOf(graph, 'a').width).toBe(320);
    expect(itemSizingOf(graph, 'a')?.horizontal).toBe('fill');
    expect(itemSizingOf(graph, 'b')).toBeUndefined();
    expect(commits).toEqual(['Resize']);
  });

  it('keeps Fixed away from the extent, and under the snap bypass', async () => {
    const graph = createStandaloneSceneGraph();
    addPaddedAutoLayoutFrame(graph, 'parent', {
      x: 0,
      y: 0,
      width: 400,
      height: 200,
    });
    addRect(
      graph,
      { id: 'child', x: 10, y: 10, width: 100, height: 50 },
      'parent',
    );
    const selectedIds = new Set(['child']);
    const { ctx } = makeCtx(graph, selectedIds);

    await resize(graph, ctx, selectedIds, 's', { x: 0, y: 100 });
    expect(transformOf(graph, 'child').height).toBe(150);
    expect(itemSizingOf(graph, 'child')?.vertical ?? 'fixed').toBe('fixed');

    const grab = handlePoint(graph, ctx, selectedIds, 's');
    const interaction = new TransformInteraction(ctx);
    interaction.onPointerDown(ptr('pointerdown', grab.x, grab.y), grab, RECT);
    const target = { x: grab.x, y: grab.y + 28 };
    interaction.onPointerMove(
      ptr('pointermove', target.x, target.y, { ctrlKey: true }),
      target,
      RECT,
    );
    await interaction.onPointerUp(ptr('pointerup', target.x, target.y));
    expect(transformOf(graph, 'child').height).toBe(178);
    expect(itemSizingOf(graph, 'child')?.vertical ?? 'fixed').toBe('fixed');
  });

  it('offers no Fill extent on an axis the parent hugs', async () => {
    const graph = createStandaloneSceneGraph();
    addPaddedAutoLayoutFrame(
      graph,
      'parent',
      { x: 0, y: 0, width: 400, height: 200 },
      { horizontal: 'fixed', vertical: 'hug' },
    );
    addRect(
      graph,
      { id: 'child', x: 10, y: 10, width: 100, height: 50 },
      'parent',
    );
    const selectedIds = new Set(['child']);
    const { ctx } = makeCtx(graph, selectedIds);

    await resize(graph, ctx, selectedIds, 's', { x: 0, y: 130 });

    expect(transformOf(graph, 'child').height).toBe(180);
    expect(itemSizingOf(graph, 'child')).toBeUndefined();
  });
});

describe('TransformInteraction — double-clicking a handle sets sizing', () => {
  it('returns both axes of an auto-layout frame to Hug from a corner, in one edit', async () => {
    const graph = createStandaloneSceneGraph();
    addPaddedAutoLayoutFrame(graph, 'frame', {
      x: 0,
      y: 0,
      width: 300,
      height: 200,
    });
    const selectedIds = new Set(['frame']);
    const { ctx, commits } = makeCtx(graph, selectedIds);

    expect(await doubleClickHandle(graph, ctx, selectedIds, 'se')).toBe(true);

    expect(containerSizingOf(graph, 'frame')).toEqual({
      horizontal: 'hug',
      vertical: 'hug',
    });
    expect(commits).toEqual(['Resize to Hug']);
  });

  it('makes a Fill child frame Hug on the edge axis, item and container together', async () => {
    const graph = createStandaloneSceneGraph();
    addPaddedAutoLayoutFrame(graph, 'parent', {
      x: 0,
      y: 0,
      width: 400,
      height: 200,
    });
    addPaddedAutoLayoutFrame(
      graph,
      'inner',
      { x: 10, y: 10, width: 380, height: 50 },
      { horizontal: 'fixed', vertical: 'fixed' },
    );
    graph.moveNode('inner', 'parent');
    graph.updateComponent('inner', 'layoutChild', {
      ...DEFAULT_FLEX_ITEM_LAYOUT,
      sizing: { horizontal: 'fill', vertical: 'fixed' },
    });
    const selectedIds = new Set(['inner']);
    const { ctx, commits } = makeCtx(graph, selectedIds);

    expect(await doubleClickHandle(graph, ctx, selectedIds, 'e')).toBe(true);

    expect(containerSizingOf(graph, 'inner')?.horizontal).toBe('hug');
    expect(itemSizingOf(graph, 'inner')?.horizontal).toBe('hug');
    expect(containerSizingOf(graph, 'inner')?.vertical).toBe('fixed');
    expect(commits).toEqual(['Resize to Hug']);
  });

  it('sets a child to Fill on Alt+double-click and fixes a Hug parent on that axis', async () => {
    const graph = createStandaloneSceneGraph();
    addPaddedAutoLayoutFrame(
      graph,
      'parent',
      { x: 0, y: 0, width: 400, height: 200 },
      { horizontal: 'hug', vertical: 'fixed' },
    );
    addRect(
      graph,
      { id: 'child', x: 10, y: 10, width: 100, height: 50 },
      'parent',
    );
    const selectedIds = new Set(['child']);
    const { ctx, commits } = makeCtx(graph, selectedIds);

    expect(await doubleClickHandle(graph, ctx, selectedIds, 'w', true)).toBe(
      true,
    );

    expect(itemSizingOf(graph, 'child')).toEqual({
      horizontal: 'fill',
      vertical: 'fixed',
    });
    expect(containerSizingOf(graph, 'parent')?.horizontal).toBe('fixed');
    expect(commits).toEqual(['Resize to Fill']);
  });

  it('fills both axes from a corner on Alt+double-click', async () => {
    const graph = createStandaloneSceneGraph();
    addPaddedAutoLayoutFrame(graph, 'parent', {
      x: 0,
      y: 0,
      width: 400,
      height: 200,
    });
    addRect(
      graph,
      { id: 'child', x: 10, y: 10, width: 100, height: 50 },
      'parent',
    );
    const selectedIds = new Set(['child']);
    const { ctx, commits } = makeCtx(graph, selectedIds);

    expect(await doubleClickHandle(graph, ctx, selectedIds, 'ne', true)).toBe(
      true,
    );

    expect(itemSizingOf(graph, 'child')).toEqual({
      horizontal: 'fill',
      vertical: 'fill',
    });
    expect(commits).toEqual(['Resize to Fill']);
  });

  it.each([
    ['e', 'fixed', 'auto-width'],
    ['s', 'fixed', 'auto-height'],
    ['e', 'auto-height', 'auto-both'],
    ['se', 'fixed', 'auto-both'],
  ] as const)(
    'hugs text on the %s handle: %s becomes %s',
    async (position, from, to) => {
      const graph = createStandaloneSceneGraph();
      graph.addNode({
        ...createNode('text', {
          transform: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
        }),
        id: 't',
      });
      graph.updateComponent('t', 'text', { autoResize: from });
      const selectedIds = new Set(['t']);
      const { ctx, commits } = makeCtx(graph, selectedIds);

      expect(await doubleClickHandle(graph, ctx, selectedIds, position)).toBe(
        true,
      );

      expect(graph.getNode('t')?.components.text?.autoResize).toBe(to);
      expect(commits).toEqual(['Resize to Hug']);
    },
  );

  it('leaves a node without auto layout or text to an ordinary resize', async () => {
    const graph = createStandaloneSceneGraph();
    addRect(graph, { id: 'r', x: 0, y: 0, width: 100, height: 50 });
    const selectedIds = new Set(['r']);
    const { ctx, commits } = makeCtx(graph, selectedIds);

    expect(await doubleClickHandle(graph, ctx, selectedIds, 'e')).toBe(true);
    expect(await doubleClickHandle(graph, ctx, selectedIds, 'e', true)).toBe(
      true,
    );

    expect(graph.getNode('r')?.components.layoutChild).toBeUndefined();
    expect(transformOf(graph, 'r').width).toBe(100);
    expect(commits).toEqual([]);
  });
});

// ── Change #2: the same frame reflows its children in both contexts ─────────

/**
 * `TransformInteraction` used to capture the constraint subtree only when the
 * selection held exactly one node, so a frame reflowed its children when dragged
 * alone and left them where they were when dragged as part of a selection. That
 * was an implementation limit, not a rule: whether a child moves is decided by
 * the parent's size change and the child's own constraint.
 *
 * The assertion is the EQUALITY of the two runs, not a particular number — the
 * question is whether one frame behaves the same way twice. Whether the
 * constraint rule itself is right is pinned by `constraintReflow.test.ts`.
 */
describe('TransformInteraction resize — a frame reflows its children the same way alone and in a selection', () => {
  /** `f` is 200×200 at the root, its child pinned to the right edge with zero margin. */
  function seed(graph: Graph): void {
    addFrame(graph, 'f', { x: 0, y: 0, width: 200, height: 200 });
    addRect(
      graph,
      {
        id: 'kid',
        x: 150,
        y: 150,
        width: 50,
        height: 50,
        constraints: { horizontal: 'max', vertical: 'min' },
      },
      'f',
    );
  }

  it('moves the child by the frame growth whether or not something else is selected', async () => {
    // ── Run A: the frame alone. Its own box is the selection box, so the east
    // handle sits at x = 200 and a drag of +100 takes it to 300 wide.
    const soloGraph = createStandaloneSceneGraph();
    seed(soloGraph);
    const soloSelection = new Set(['f']);
    const solo = makeCtx(soloGraph, soloSelection);
    await resize(soloGraph, solo.ctx, soloSelection, 'e', { x: 100, y: 0 });

    expect(solo.commits).toEqual(['Resize']);
    expect(transformOf(soloGraph, 'f').width).toBe(300);
    const xSolo = transformOf(soloGraph, 'kid').x;

    // ── Run B: the same frame inside a two-element selection. The hull spans
    // x ∈ [0, 450] (the frame plus `other` at 400..450), so a drag of +225 makes
    // the factor (450 + 225) / 450 = 1.5 and takes the frame from 200 to 300 —
    // the SAME growth as run A, reached through the scope path.
    const multiGraph = createStandaloneSceneGraph();
    seed(multiGraph);
    addRect(multiGraph, { id: 'other', x: 400, y: 0, width: 50, height: 50 });
    const multiSelection = new Set(['f', 'other']);
    const multi = makeCtx(multiGraph, multiSelection);
    await resize(multiGraph, multi.ctx, multiSelection, 'e', { x: 225, y: 0 });

    expect(multi.commits).toEqual(['Resize']);
    expect(transformOf(multiGraph, 'f').width).toBe(300);
    const xInSelection = transformOf(multiGraph, 'kid').x;

    // THE CLAIM: one frame, one behaviour.
    expect(xInSelection).toBe(xSolo);
    // …and it is the reflow, not both runs failing to move the child. A right
    // pin with a zero margin follows the whole +100: 150 → 250.
    expect(xSolo).toBe(250);
  });
});

// ── The divergence: mirror vs reflect ───────────────────────────────────────

/**
 * Dragging a handle PAST its anchor mirrors the selection. The single-element
 * path used to reflect its box into positive extent instead and leave the node
 * un-mirrored, because its patch type carried no `flipHorizontal` to put the
 * reflection in — so the same gesture produced different content depending on
 * how many things were selected. Both paths now compose one affine and read the
 * reflection back off it.
 */
describe('TransformInteraction resize — dragging past the anchor mirrors, whatever is selected', () => {
  it('mirrors a lone element exactly as it mirrors one of a pair', async () => {
    // ── Lone: a 100-wide box, east handle dragged 200 to the left. The factor is
    // −1 about the west edge at x = 0, so the box lands on −100..0, mirrored.
    const loneGraph = createStandaloneSceneGraph();
    addRect(loneGraph, { id: 'a', x: 0, y: 0, width: 100, height: 100 });
    const loneSelection = new Set(['a']);
    const lone = makeCtx(loneGraph, loneSelection);
    await resize(loneGraph, lone.ctx, loneSelection, 'e', { x: -200, y: 0 });

    const loneBox = transformOf(loneGraph, 'a');
    expect(loneBox.flipHorizontal).toBe(true);
    expect(loneBox.width).toBe(100);
    expect(loneBox.x).toBe(-100);

    // ── In a pair: the hull is 400 wide, so the same −1 factor needs a drag of
    // 800. `a` was adjacent to the anchor and stays adjacent to it.
    const pairGraph = createStandaloneSceneGraph();
    addRect(pairGraph, { id: 'a', x: 0, y: 0, width: 100, height: 100 });
    addRect(pairGraph, { id: 'b', x: 300, y: 0, width: 100, height: 100 });
    const pairSelection = new Set(['a', 'b']);
    const pair = makeCtx(pairGraph, pairSelection);
    await resize(pairGraph, pair.ctx, pairSelection, 'e', { x: -800, y: 0 });

    // THE CLAIM: the same gesture on the same box, one answer. The pair's
    // numbers are pinned to the lone run rather than to literals of their own,
    // so this comparison is the only thing holding them — restate them and the
    // two runs could drift apart while every assertion stayed green.
    const pairBox = transformOf(pairGraph, 'a');
    expect({
      x: pairBox.x,
      width: pairBox.width,
      flipHorizontal: pairBox.flipHorizontal,
    }).toEqual({
      x: loneBox.x,
      width: loneBox.width,
      flipHorizontal: loneBox.flipHorizontal,
    });
    // …and its sibling mirrored too, so this is the whole scope and not one box.
    expect(transformOf(pairGraph, 'b').flipHorizontal).toBe(true);
  });
});

// ── A lone element still measures its own turned box ────────────────────────

const DEG = Math.PI / 180;

/** Rotate a vector about the origin — written out here so the expectation does
 *  not restate the code under test. */
function turn(v: Point, deg: number): Point {
  return {
    x: v.x * Math.cos(deg * DEG) - v.y * Math.sin(deg * DEG),
    y: v.x * Math.sin(deg * DEG) + v.y * Math.cos(deg * DEG),
  };
}

/**
 * CHARACTERISATION. A lone element's selection box is drawn turned with it, so
 * its east handle grows it along its OWN axis and leaves it a rectangle. That is
 * how the single-element path always behaved, and routing it through the scope
 * pipeline must not quietly move it into the parent's frame — where the same
 * drag would shear it.
 *
 * Hand-derived for a 100×100 square at 30° with its origin at the parent origin:
 *
 *     centre (50, 50); east-handle world point = centre + R(30)·(50, 0)
 *                                              = (93.301270, 75)
 *     west-edge midpoint (the anchor)          = centre − R(30)·(50, 0)
 *                                              = (6.698730, 25)
 *     after a drag of +100 along its own X the centre is anchor + 100·(cos30, sin30)
 *                                              = (93.301270, 75)
 *     so the box origin is that centre less half of the NEW 200×100 size
 *                                              = (−6.698730, 25)
 */
describe('TransformInteraction resize — a lone turned element grows along its own axis', () => {
  const ANGLE = 30;

  it('keeps it a rectangle and grows it by exactly the drag', async () => {
    expect(ANGLE % 45).not.toBe(0);
    const graph = createStandaloneSceneGraph();
    addRect(graph, {
      id: 'r',
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      rotation: ANGLE,
    });
    const selectedIds = new Set(['r']);
    const { ctx, commits } = makeCtx(graph, selectedIds);

    // The chrome puts the east handle on the element's own east edge.
    const grab = handlePoint(graph, ctx, selectedIds, 'e');
    expect(grab.x).toBeCloseTo(93.30127, 5);
    expect(grab.y).toBeCloseTo(75, 5);

    await resize(graph, ctx, selectedIds, 'e', turn({ x: 100, y: 0 }, ANGLE));

    expect(commits).toEqual(['Resize']);
    const box = transformOf(graph, 'r');
    expect(box.width).toBe(200);
    expect(box.height).toBe(100);
    expect(box.rotation).toBeCloseTo(ANGLE, 9);
    // NOT sheared — the drag ran along an axis the element is aligned with.
    expect(box.skew ?? 0).toBeCloseTo(0, 9);
    expect(box.x).toBeCloseTo(-6.69873, 0);
    expect(box.y).toBeCloseTo(25, 0);
  });
});

/**
 * A ROTATED ANCESTOR is the only case that can tell the drag's two spellings
 * apart. The gesture measures its drag in WORLD space and every scope works in
 * its parent's, and under an unrotated ancestor those differ by a translation —
 * which a direction vector cannot see, so every other case in this file passes
 * either way.
 *
 * Here the frame is turned by 40°, so the element's own east axis points 40° off
 * world east. A drag ALONG that axis must grow the element by its full length;
 * a drag left in world space would contribute only its projection, `cos 40`, and
 * the element would come out 176.6 wide instead of 200.
 *
 * Only the COMMIT is asserted. The live preview lifts a parent-local patch to
 * world with the parent's offset, which is exact only while the ancestors are
 * unrotated — a limitation every local partial in `TransformInteraction` shares
 * and which is not this test's subject.
 */
describe('TransformInteraction resize — an element inside a turned frame', () => {
  const FRAME_ROTATION = 40;

  it('grows by the whole drag measured along the box own axis', async () => {
    expect(FRAME_ROTATION % 45).not.toBe(0);
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'turned', { x: 500, y: 300, width: 2000, height: 2000 });
    graph.updateComponent('turned', 'transform', { rotation: FRAME_ROTATION });
    addRect(
      graph,
      { id: 'child', x: 100, y: 100, width: 100, height: 100 },
      'turned',
    );

    const selectedIds = new Set(['child']);
    const { ctx, commits } = makeCtx(graph, selectedIds);
    await resize(
      graph,
      ctx,
      selectedIds,
      'e',
      turn({ x: 100, y: 0 }, FRAME_ROTATION),
    );

    expect(commits).toEqual(['Resize']);
    const box = transformOf(graph, 'child');
    expect(box.width).toBe(200);
    expect(box.height).toBe(100);
    // Written in the PARENT's space: a patch that stayed in world would land
    // hundreds of units away, because the child orbits its turned frame.
    expect(box.x).toBe(100);
    expect(box.y).toBe(100);
    // The frame's 40° is the frame's, and none of it leaks into the child.
    expect(box.rotation).toBeCloseTo(0, 9);
    expect(box.skew ?? 0).toBeCloseTo(0, 9);
  });

  /**
   * A presence override's `rotation` is read as the node's WORLD angle — that is
   * what makes chrome and remote peers independent of which parent a node sits
   * under — while a scope patch carries the node's OWN. Under an unrotated
   * ancestor the two are the same number, so a patch written straight into the
   * slot is invisible everywhere except here.
   *
   * Unlike the position lift, this one is EXACT: `getWorldTransform` sums
   * ancestor rotations additively, so the ancestors' share is the difference
   * between the two committed angles and carries across unchanged.
   */
  it('previews the WORLD angle, not the local one it just wrote', () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'turned', { x: 500, y: 300, width: 2000, height: 2000 });
    graph.updateComponent('turned', 'transform', { rotation: FRAME_ROTATION });
    addRect(
      graph,
      { id: 'child', x: 100, y: 100, width: 100, height: 100 },
      'turned',
    );

    const selectedIds = new Set(['child']);
    const { ctx, presence } = makeCtx(graph, selectedIds);
    const grab = handlePoint(graph, ctx, selectedIds, 'e');
    const interaction = new TransformInteraction(ctx);
    interaction.onPointerDown(ptr('pointerdown', grab.x, grab.y), grab, RECT);
    const drag = turn({ x: 100, y: 0 }, FRAME_ROTATION);
    const target = { x: grab.x + drag.x, y: grab.y + drag.y };
    interaction.onPointerMove(
      ptr('pointermove', target.x, target.y),
      target,
      RECT,
    );

    const preview = (
      presence.getLocalPresence() as {
        overrides: Map<
          string,
          { transform?: { rotation: number; width: number } }
        >;
      }
    ).overrides.get('child')!.transform!;
    expect(preview.width).toBe(200);
    // The child's LOCAL angle is 0 and its WORLD angle is the frame's 40.
    expect(preview.rotation).toBeCloseTo(FRAME_ROTATION, 9);
  });

  it('projects a horizontal screen drag into the turned box axes', async () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'turned', { x: 500, y: 300, width: 2000, height: 2000 });
    graph.updateComponent('turned', 'transform', { rotation: 37 });
    addRect(
      graph,
      { id: 'child', x: 100, y: 80, width: 260, height: 150 },
      'turned',
    );

    const selectedIds = new Set(['child']);
    const { ctx, commits } = makeCtx(graph, selectedIds);
    const fixedBefore = handlePoint(graph, ctx, selectedIds, 'w');
    const grab = handlePoint(graph, ctx, selectedIds, 'e');

    // Independent oracle: the parent's rotation about its own centre is written
    // out as scalar trig, with no production geometry or placement helper.
    const radians = (37 * Math.PI) / 180;
    const cos = Math.cos(radians);
    const sin = Math.sin(radians);
    const parentPoint = (point: Point): Point => {
      const dx = point.x - 1000;
      const dy = point.y - 1000;
      return {
        x: 1500 + dx * cos - dy * sin,
        y: 1300 + dx * sin + dy * cos,
      };
    };
    const fixedLocal = { x: 100, y: 155 };
    const fixed = parentPoint(fixedLocal);
    expectPointClose(fixedBefore, fixed, 1e-9);
    expectPointClose(grab, parentPoint({ x: 360, y: 155 }), 1e-9);

    const screenDrag = { x: 80, y: 0 };
    const boxLocalFactor = 1 + (screenDrag.x * cos + screenDrag.y * sin) / 260;
    const worldAxisFactor = 1 + screenDrag.x / 260;
    const originalLocalCorners = [
      { x: 100, y: 80 },
      { x: 360, y: 80 },
      { x: 360, y: 230 },
      { x: 100, y: 230 },
    ];
    const stretch = (point: Point, factor: number): Point =>
      parentPoint({
        x: fixedLocal.x + factor * (point.x - fixedLocal.x),
        y: point.y,
      });
    const expectedCorners = originalLocalCorners.map((corner) =>
      stretch(corner, boxLocalFactor),
    );
    const worldAxisCorners = originalLocalCorners.map((corner) =>
      stretch(corner, worldAxisFactor),
    );
    expect(
      Math.max(
        ...expectedCorners.map((corner, index) =>
          Math.hypot(
            corner.x - worldAxisCorners[index]!.x,
            corner.y - worldAxisCorners[index]!.y,
          ),
        ),
      ),
    ).toBeGreaterThan(5);

    await resize(graph, ctx, selectedIds, 'e', screenDrag);
    expect(commits).toEqual(['Resize']);

    const actualCorners = getNodeWorldCorners(graph, 'child');
    if (!actualCorners) throw new Error('child has no committed world corners');
    actualCorners.forEach((corner, index) => {
      expectPointClose(corner, expectedCorners[index]!);
    });
    const fixedAfter = buildSelectionHitGeometry({
      selectedIds,
      graph,
      presence: ctx.presence,
      worldTransformCache: new WorldTransformCache(),
      viewport: VIEWPORT,
      editingNodeId: null,
      hoveredId: null,
    }).handles.find((handle) => handle.position === 'w');
    if (!fixedAfter)
      throw new Error('selection advertises no west handle after resize');
    expectPointClose({ x: fixedAfter.screenX, y: fixedAfter.screenY }, fixed);
  });
});

describe('TransformInteraction resize — full-affine live geometry', () => {
  it('projects an unchanged child through an ancestor-only live rotation', () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'outer', { x: 85, y: -40, width: 900, height: 700 });
    graph.updateComponent('outer', 'transform', { rotation: 17, skew: 31 });
    addFrame(
      graph,
      'parent',
      { x: 130, y: 95, width: 460, height: 360 },
      'outer',
    );
    graph.updateComponent('parent', 'transform', { rotation: -23, skew: -19 });
    addRect(
      graph,
      {
        id: 'child',
        x: 48,
        y: 62,
        width: 96,
        height: 54,
        rotation: 28,
        skew: 11,
      },
      'parent',
    );

    const { ctx, presence } = makeCtx(graph, new Set(['parent']));
    const parentLocal = transformOf(graph, 'parent');
    const parentWorld = ctx.worldTransformCache.get(graph, 'parent');
    const parentOffset = getParentWorldOffset(graph, 'outer');
    const targetRotation = parentLocal.rotation + 47;
    const livePresence: GesturePresence = {
      gestureId: 'ancestor-only-rotate',
      kind: 'rotate',
      nodeIds: ['parent'],
      overrides: new Map([
        [
          'parent',
          {
            transform: {
              ...parentLocal,
              x: parentLocal.x + parentOffset.x,
              y: parentLocal.y + parentOffset.y,
              rotation:
                parentWorld.rotation - parentLocal.rotation + targetRotation,
            },
          },
        ],
      ]),
    };
    presence.setLocalPresence(livePresence);

    const committedCorners = getNodeWorldCorners(graph, 'child');
    if (!committedCorners) throw new Error('child has no committed corners');
    const bodyBoxes = presenceBodyBoxes(graph, ['parent'], livePresence);
    const bodyCorners = cornersFromBodyBox(graph, 'child', bodyBoxes);
    expect(bodyCorners[0]!.x).not.toBeCloseTo(committedCorners[0]!.x, 7);
    const liveCorners = getEffectiveWorldCorners(
      graph,
      ctx.worldTransformCache,
      ctx.presence,
      'child',
    );
    if (!liveCorners) throw new Error('child has no live corners');
    expectCornersClose(liveCorners, bodyCorners);

    const childLocal = transformOf(graph, 'child');
    const bodyWorld = presenceBodyWorldAffine(graph, 'child', bodyBoxes);
    const bodyCentre = mapAffinePoint(bodyWorld, {
      x: childLocal.width / 2,
      y: childLocal.height / 2,
    });
    const bodyAngles = decomposeAffine(bodyWorld);
    const liveCompatibility = getEffectiveWorldTransform(
      graph,
      ctx.worldTransformCache,
      ctx.presence,
      'child',
    );
    expect(liveCompatibility.x).toBeCloseTo(
      bodyCentre.x - childLocal.width / 2,
      7,
    );
    expect(liveCompatibility.y).toBeCloseTo(
      bodyCentre.y - childLocal.height / 2,
      7,
    );
    expect(liveCompatibility.rotation).toBeCloseTo(bodyAngles.rotation, 7);
    expect(liveCompatibility.skew).toBeCloseTo(bodyAngles.skew, 7);
  });

  it('projects a carried child through its selected group live scale before commit', async () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'outer', { x: 85, y: -40, width: 900, height: 700 });
    graph.updateComponent('outer', 'transform', { rotation: 17, skew: 31 });
    // A group scales its contents on a plain handle drag.
    graph.addNode(
      {
        ...createNode('group', {
          transform: { x: 130, y: 95, width: 460, height: 360, rotation: 0 },
        }),
        id: 'selected',
      },
      'outer',
    );
    graph.updateComponent('selected', 'transform', {
      rotation: -23,
      skew: -19,
    });
    // A group's box is its children's union; the span keeps it at 460 × 360
    // so the live refit and the commit describe the same group.
    addRect(
      graph,
      { id: 'span', x: 0, y: 0, width: 460, height: 360 },
      'selected',
    );
    addRect(
      graph,
      {
        id: 'carried',
        x: 48,
        y: 62,
        width: 96,
        height: 54,
        rotation: 28,
        skew: 11,
      },
      'selected',
    );

    const selectedIds = new Set(['selected']);
    const { ctx, presence } = makeCtx(graph, selectedIds);
    const grab = handlePoint(graph, ctx, selectedIds, 'e');
    const interaction = new TransformInteraction(ctx);
    const mod = {};
    expect(
      interaction.onPointerDown(
        ptr('pointerdown', grab.x, grab.y, mod),
        grab,
        RECT,
      ),
    ).toBe(true);
    const target = { x: grab.x + 117, y: grab.y - 31 };
    interaction.onPointerMove(
      ptr('pointermove', target.x, target.y, mod),
      target,
      RECT,
    );

    const livePresence = presence.getLocalPresence() as GesturePresence;
    expect(livePresence.kind).toBe('scale');
    expect(livePresence.overrides.has('selected')).toBe(true);
    expect(livePresence.overrides.has('carried')).toBe(true);
    const bodyBoxes = presenceBodyBoxes(
      graph,
      ['selected', 'carried'],
      livePresence,
    );
    const bodyCorners = cornersFromBodyBox(graph, 'carried', bodyBoxes);
    const liveCorners = getEffectiveWorldCorners(
      graph,
      ctx.worldTransformCache,
      ctx.presence,
      'carried',
    );
    if (!liveCorners) throw new Error('carried child has no live corners');
    expectCornersClose(liveCorners, bodyCorners);

    const bodyLocal = bodyBoxes.get('carried')!;
    const bodyWorld = presenceBodyWorldAffine(graph, 'carried', bodyBoxes);
    const bodyCentre = mapAffinePoint(bodyWorld, {
      x: bodyLocal.width / 2,
      y: bodyLocal.height / 2,
    });
    const bodyAngles = decomposeAffine(bodyWorld);
    const liveCompatibility = getEffectiveWorldTransform(
      graph,
      ctx.worldTransformCache,
      ctx.presence,
      'carried',
    );
    expect(liveCompatibility.x).toBeCloseTo(
      bodyCentre.x - bodyLocal.width / 2,
      7,
    );
    expect(liveCompatibility.y).toBeCloseTo(
      bodyCentre.y - bodyLocal.height / 2,
      7,
    );
    expect(liveCompatibility.rotation).toBeCloseTo(bodyAngles.rotation, 7);
    expect(liveCompatibility.skew).toBeCloseTo(bodyAngles.skew, 7);

    await interaction.onPointerUp(ptr('pointerup', target.x, target.y, mod));
    const committedCorners = getNodeWorldCorners(graph, 'carried');
    if (!committedCorners)
      throw new Error('carried child has no committed corners');
    expectCornersClose(bodyCorners, committedCorners);
    expectCornersClose(liveCorners, committedCorners);
    const committedWorld = getWorldTransform(graph, 'carried');
    expect(liveCompatibility.x).toBeCloseTo(committedWorld.x, 7);
    expect(liveCompatibility.y).toBeCloseTo(committedWorld.y, 7);
    expect(liveCompatibility.rotation).toBeCloseTo(committedWorld.rotation, 7);
    expect(liveCompatibility.skew).toBeCloseTo(committedWorld.skew, 7);
  });

  it('keeps body, selection corners, and the published fixed anchor on the parent-world × local oracle', () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'outer', { x: 85, y: -40, width: 900, height: 700 });
    graph.updateComponent('outer', 'transform', { rotation: 17, skew: 31 });
    addFrame(
      graph,
      'parent',
      { x: 130, y: 95, width: 460, height: 360 },
      'outer',
    );
    graph.updateComponent('parent', 'transform', { rotation: -23, skew: -19 });
    addRect(
      graph,
      {
        id: 'child',
        x: 48,
        y: 62,
        width: 96,
        height: 54,
        rotation: 28,
        skew: 11,
      },
      'parent',
    );

    const selectedIds = new Set(['child']);
    const { ctx, presence } = makeCtx(graph, selectedIds);
    const committedLocal = { ...transformOf(graph, 'child') };
    const committedWorld = ctx.worldTransformCache.get(graph, 'child');
    const startAnchor = selectionCorners(graph, ctx, 'child').fixedAnchor;
    const grab = handlePoint(graph, ctx, selectedIds, 'e');
    const interaction = new TransformInteraction(ctx);
    expect(
      interaction.onPointerDown(ptr('pointerdown', grab.x, grab.y), grab, RECT),
    ).toBe(true);
    const target = { x: grab.x + 83, y: grab.y - 27 };
    interaction.onPointerMove(
      ptr('pointermove', target.x, target.y),
      target,
      RECT,
    );

    const livePresence = presence.getLocalPresence() as GesturePresence;
    const override = livePresence.overrides.get('child')!.transform!;
    const offset = getParentWorldOffset(graph, 'parent');
    const recoveredLocal = {
      ...committedLocal,
      x: override.x - offset.x,
      y: override.y - offset.y,
      width: override.width,
      height: override.height,
      rotation:
        committedLocal.rotation +
        wrapSignedDegrees(override.rotation - committedWorld.rotation),
      skew: override.skew ?? committedLocal.skew,
      flipHorizontal: override.flipHorizontal ?? committedLocal.flipHorizontal,
    };
    expect(recoveredLocal.width).not.toBe(committedLocal.width);
    expect(recoveredLocal.width / committedLocal.width).not.toBeCloseTo(
      recoveredLocal.height / committedLocal.height,
      4,
    );
    const oracle = cornersForLocalTransform(graph, 'parent', recoveredLocal);

    const liveSelection = selectionCorners(graph, ctx, 'child');
    expectCornersClose(liveSelection.corners, oracle);
    expectCornersClose(
      presenceBodyCorners(
        graph,
        'child',
        livePresence,
        committedLocal,
        committedWorld,
      ),
      oracle,
    );
    expectPointClose(liveSelection.fixedAnchor, startAnchor);

    interaction.destroy();
  });

  it('encodes a nested width-only constraint patch from committed local x/y and previews the committed corners', async () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'outer', { x: -70, y: 55, width: 900, height: 700 });
    graph.updateComponent('outer', 'transform', { rotation: 21 });
    addFrame(
      graph,
      'frame',
      { x: 140, y: 90, width: 240, height: 180 },
      'outer',
    );
    addRect(
      graph,
      {
        id: 'stretch',
        x: 25,
        y: 38,
        width: 110,
        height: 44,
        rotation: 9,
        skew: -7,
        constraints: { horizontal: 'stretch', vertical: 'min' },
      },
      'frame',
    );

    const selectedIds = new Set(['frame']);
    const { ctx, presence } = makeCtx(graph, selectedIds);
    const committedLocal = { ...transformOf(graph, 'stretch') };
    const committedWorld = ctx.worldTransformCache.get(graph, 'stretch');
    const grab = handlePoint(graph, ctx, selectedIds, 'e');
    const interaction = new TransformInteraction(ctx);
    expect(
      interaction.onPointerDown(ptr('pointerdown', grab.x, grab.y), grab, RECT),
    ).toBe(true);
    const drag = turn({ x: 91, y: 0 }, 21);
    const target = { x: grab.x + drag.x, y: grab.y + drag.y };
    interaction.onPointerMove(
      ptr('pointermove', target.x, target.y),
      target,
      RECT,
    );

    const livePresence = presence.getLocalPresence() as GesturePresence;
    const override = livePresence.overrides.get('stretch')!.transform!;
    const offset = getParentWorldOffset(graph, 'frame');
    expect(override.width).not.toBe(committedLocal.width);
    expect(override.height).toBe(committedLocal.height);
    expect(override.x).toBeCloseTo(committedLocal.x + offset.x, 9);
    expect(override.y).toBeCloseTo(committedLocal.y + offset.y, 9);

    const liveSelection = selectionCorners(graph, ctx, 'stretch').corners;
    const liveBody = presenceBodyCorners(
      graph,
      'stretch',
      livePresence,
      committedLocal,
      committedWorld,
    );
    const liveOracle = cornersForLocalTransform(graph, 'frame', {
      ...committedLocal,
      width: override.width,
      height: override.height,
    });
    expectCornersClose(liveSelection, liveOracle);
    expectCornersClose(liveBody, liveOracle);
    const liveCompatibilityWorld = getEffectiveWorldTransform(
      graph,
      ctx.worldTransformCache,
      ctx.presence,
      'stretch',
    );
    expect(liveCompatibilityWorld.x).not.toBeCloseTo(override.x, 7);
    expect(liveCompatibilityWorld.y).not.toBeCloseTo(override.y, 7);
    await interaction.onPointerUp(ptr('pointerup', target.x, target.y));
    const committedCorners = getNodeWorldCorners(graph, 'stretch');
    if (!committedCorners)
      throw new Error('constraint child has no committed corners');

    expect(transformOf(graph, 'stretch').x).toBe(committedLocal.x);
    expect(transformOf(graph, 'stretch').y).toBe(committedLocal.y);
    expect(transformOf(graph, 'stretch').width).toBe(override.width);
    expect(transformOf(graph, 'stretch').height).toBe(override.height);
    expectCornersClose(liveSelection, committedCorners);
    expectCornersClose(liveBody, committedCorners);
    const releasedWorld = getWorldTransform(graph, 'stretch');
    expect(liveCompatibilityWorld.x).toBeCloseTo(releasedWorld.x, 7);
    expect(liveCompatibilityWorld.y).toBeCloseTo(releasedWorld.y, 7);
    expect(liveCompatibilityWorld.rotation).toBeCloseTo(
      releasedWorld.rotation,
      7,
    );
    expect(liveCompatibilityWorld.skew).toBeCloseTo(releasedWorld.skew, 7);
  });
});

// ── A multi-element selection measures the axis-aligned hull ────────────────

/**
 * MEASURED: a multi-element selection's box stays axis-aligned even when every
 * member shares a rotation, and stretching it SHEARS those members (see the
 * header of `packages/engine/__tests__/selection/__goldens__/scopeTransforms.ts`).
 * A resize measured in the members' shared frame would leave each of them a
 * rectangle, which is how the two are told apart.
 *
 * The pair below is the audit's shape — a square and a long bar, both at 30°, so
 * the layout is lopsided along the shared frame's own axis and the two candidate
 * boxes cannot coincide. Their union in parent space is hand-derived:
 *
 *     square centre  (50, 50), 100×100 at 30° → ±68.301270 on both axes
 *     bar    centre (110, 150),  20×300 at 30° → ±83.660254 on x, ±134.903811 on y
 *     union x ∈ [−18.301270, 193.660254] → width  211.961524
 *     union y ∈ [−18.301270, 284.903811] → height 303.205081
 */
describe('TransformInteraction resize — a turned multi-selection is stretched along world axes', () => {
  const ANGLE = 30;
  const ORIGIN = { x: 500, y: 300 };
  const HULL = {
    x: -18.30127,
    y: -18.30127,
    width: 211.961524,
    height: 303.205081,
  };
  const DRAG = 100;
  const MEMBERS: readonly RectSpec[] = [
    { id: 'square', x: 0, y: 0, width: 100, height: 100, rotation: ANGLE },
    { id: 'bar', x: 100, y: 0, width: 20, height: 300, rotation: ANGLE },
  ];

  it('shears every member and grows the hull by exactly the drag', async () => {
    expect(ANGLE % 45).not.toBe(0);
    const graph = createStandaloneSceneGraph();
    // The frame sits away from the origin, so a patch that never left world
    // space would land 500/300 out in every assertion below.
    addFrame(graph, 'f1', { ...ORIGIN, width: 2000, height: 2000 });
    for (const m of MEMBERS) addRect(graph, m, 'f1');

    const selectedIds = new Set(MEMBERS.map((m) => m.id));
    const { ctx, commits } = makeCtx(graph, selectedIds);

    // The chrome puts the east handle on the hull's east edge, in world space.
    const grab = handlePoint(graph, ctx, selectedIds, 'e');
    expect(grab.x).toBeCloseTo(ORIGIN.x + HULL.x + HULL.width, 4);
    expect(grab.y).toBeCloseTo(ORIGIN.y + HULL.y + HULL.height / 2, 4);

    await resize(graph, ctx, selectedIds, 'e', { x: DRAG, y: 0 });
    expect(commits).toEqual(['Resize']);

    // Closed form for a member turned by `ANGLE` under diag(f, 1), derived from
    // the two column directions rather than by composing and decomposing again.
    const f = (HULL.width + DRAG) / HULL.width;
    const sin = Math.sin(ANGLE * DEG);
    const cos = Math.cos(ANGLE * DEG);
    const expectedSkew =
      (Math.atan2(sin, f * cos) - Math.atan2(f * sin, cos)) / DEG;
    expect(expectedSkew).toBeLessThan(-1); // the case is not vacuous

    for (const m of MEMBERS) {
      const box = transformOf(graph, m.id);
      expect(box.skew, m.id).toBeCloseTo(expectedSkew, 6);
      expect(box.width, m.id).toBeCloseTo(
        m.width * Math.hypot(f * cos, sin),
        0,
      );
      expect(box.height, m.id).toBeCloseTo(
        m.height * Math.hypot(f * sin, cos),
        0,
      );
    }

    // …and the west edge of the hull did not move, while the east edge moved by
    // exactly the drag. Both are read back through the chrome's own geometry, so
    // the box the user drags and the box the gesture grew are the same box.
    const after = handlePoint(graph, ctx, selectedIds, 'e');
    expect(after.x).toBeCloseTo(grab.x + DRAG, 0);
    const west = handlePoint(graph, ctx, selectedIds, 'w');
    expect(west.x).toBeCloseTo(ORIGIN.x + HULL.x, 0);
  });
});

// ── Two parents are two scopes ─────────────────────────────────────────────

/**
 * A selection spanning two frames is two scopes, and each of them grows from its
 * OWN anchor — the same split the rotation gesture was measured to make (probe
 * R5). One rigid body over the world hull would lay both members out again
 * inside a shared box and give neither of them its own factor.
 *
 * The two scopes are given DIFFERENT widths on purpose: with equal boxes both
 * models produce the same factor and the case proves nothing.
 */
describe('TransformInteraction resize — parent scopes share one world anchor', () => {
  it('resizes members in different parents with one shared factor', async () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'f1', { x: 500, y: 300, width: 2000, height: 2000 });
    addFrame(graph, 'f2', { x: 1000, y: 700, width: 2000, height: 2000 });
    addRect(graph, { id: 'a', x: 100, y: 100, width: 100, height: 100 }, 'f1');
    addRect(graph, { id: 'd', x: 150, y: 150, width: 200, height: 100 }, 'f2');

    const selectedIds = new Set(['a', 'd']);
    const { ctx, commits } = makeCtx(graph, selectedIds);

    // TWO boxes, one per scope — the selection advertises an east handle on
    // each, at that scope's own east edge (600..700 in `f1`, 1150..1350 in
    // `f2`). There is no hull box: nothing is drawn at x = 1350 spanning both.
    const eastHandles = eachHandlePoint(graph, ctx, selectedIds, 'e');
    expect(eastHandles.map((p) => p.x)).toEqual([1350]);

    // The user grabs the FIRST scope's handle; the drag is shared by both.
    await resize(graph, ctx, selectedIds, 'e', { x: 100, y: 0 });
    expect(commits).toEqual(['Resize']);

    // Scope A's box is 100 wide → factor 2. Scope B's is 200 wide → factor 1.5.
    // Each anchors on its own west edge, so neither origin moves.
    const a = transformOf(graph, 'a');
    expect(a.x).toBe(100);
    expect(a.width).toBe(113);
    const d = transformOf(graph, 'd');
    expect(d.x).toBe(223);
    expect(d.width).toBe(227);
    // Neither scope was dragged vertically, so nothing moved on Y.
    expect(a.y).toBe(100);
    expect(d.y).toBe(150);
  });

  /**
   * The box angle belongs to the SELECTION, not to a scope. Two turned elements
   * in two frames are two ONE-MEMBER scopes, and a rule keyed on a scope's own
   * member count would hand each of them its own turned box — growing each along
   * its own axis and leaving both rectangles, while the box the user is dragging
   * is the axis-aligned hull drawn over the pair.
   *
   * Both scopes are turned by the same angle so the shear is the ONLY thing that
   * can tell the two rules apart, and their boxes are different widths so the
   * per-scope factor is exercised at the same time. Hand-derived scope widths:
   *
   *     a: 100×100 at 30° → ±(50cos30 + 50sin30)  = ±68.301270 → 136.602540
   *     d: 200×100 at 30° → ±(100cos30 + 50sin30) = ±111.602540 → 223.205081
   */
  it('shears two turned single-member scopes rather than turning each box', async () => {
    const ANGLE = 30;
    const DRAG = 100;
    const WIDTH_A = 779.9038105676659;
    const WIDTH_D = WIDTH_A;

    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'f1', { x: 500, y: 300, width: 2000, height: 2000 });
    addFrame(graph, 'f2', { x: 1000, y: 700, width: 2000, height: 2000 });
    addRect(
      graph,
      { id: 'a', x: 100, y: 100, width: 100, height: 100, rotation: ANGLE },
      'f1',
    );
    addRect(
      graph,
      { id: 'd', x: 150, y: 150, width: 200, height: 100, rotation: ANGLE },
      'f2',
    );

    const selectedIds = new Set(['a', 'd']);
    const { ctx, commits } = makeCtx(graph, selectedIds);
    await resize(graph, ctx, selectedIds, 'e', { x: DRAG, y: 0 });
    expect(commits).toEqual(['Resize']);

    const sin = Math.sin(ANGLE * DEG);
    const cos = Math.cos(ANGLE * DEG);
    const skewUnder = (f: number) =>
      (Math.atan2(sin, f * cos) - Math.atan2(f * sin, cos)) / DEG;

    const cases = [
      { id: 'a', f: (WIDTH_A + DRAG) / WIDTH_A, width: 100, height: 100 },
      { id: 'd', f: (WIDTH_D + DRAG) / WIDTH_D, width: 200, height: 100 },
    ];
    // Different boxes, different factors — so this is not one factor twice.
    expect(cases[0]!.f).toBe(cases[1]!.f);

    for (const c of cases) {
      const box = transformOf(graph, c.id);
      expect(box.skew, c.id).toBeCloseTo(skewUnder(c.f), 6);
      expect(box.skew, c.id).toBeLessThan(-1); // not vacuously zero
      expect(box.width, c.id).toBeCloseTo(
        c.width * Math.hypot(c.f * cos, sin),
        0,
      );
      expect(box.height, c.id).toBeCloseTo(
        c.height * Math.hypot(c.f * sin, cos),
        0,
      );
    }
  });
});

// ── The write boundary is fail-closed ──────────────────────────────────────

/**
 * `decodeCanonicalSkew` THROWS on a skew that cannot be persisted rather than
 * clamping it, and every scene write funnels through it. Dragging a handle right
 * onto its anchor asks for a singular matrix, which composed onto a turned member
 * decomposes to a skew of ±90° — exactly what that gate rejects. `resizeScope`
 * floors the factor for this reason, and this is the end-to-end proof that the
 * WIRED path cannot throw: the unit guard covers the matrix, not the commit.
 */
describe('TransformInteraction resize — collapsing the selection onto its anchor commits', () => {
  it('survives a drag onto the anchor with a turned member in the selection', async () => {
    const graph = createStandaloneSceneGraph();
    // Mixed rotations: the scope reports no shared orientation, so the turned
    // member sits at an angle inside a box that is not turned with it and takes
    // the full shear.
    addRect(graph, { id: 'flat', x: 0, y: 0, width: 400, height: 100 });
    addRect(graph, {
      id: 'turned',
      x: 150,
      y: 0,
      width: 100,
      height: 100,
      rotation: 30,
    });

    const selectedIds = new Set(['flat', 'turned']);
    const { ctx, commits } = makeCtx(graph, selectedIds);

    // The hull is 400 wide; dragging the east handle 400 to the left lands it
    // exactly on the anchored west edge.
    await expect(
      resize(graph, ctx, selectedIds, 'e', { x: -400, y: 0 }),
    ).resolves.toBeUndefined();

    expect(commits).toEqual(['Resize']);
    for (const id of selectedIds) {
      const box = transformOf(graph, id);
      // AND IT SURVIVES THE COLLAPSE. The gesture floors the scale factor, not
      // the size, so a 400-wide box lands on 0.04 — which the rounded write
      // policy would store as 0. A node with no extent advertises no handles
      // (`buildSelectionHitGeometry` returns EMPTY) and has no ratio to grow
      // back from (`axisFactor` answers 1 at extent 0), so a zero committed here
      // is a box the user cannot get back. `roundTransform` is what keeps a
      // POSITIVE extent positive.
      expect(box.width, id).toBeGreaterThan(0);
      expect(box.height, id).toBeGreaterThan(0);
      expect(Math.abs(box.skew ?? 0), id).toBeLessThan(90);
    }
  });
});

describe('TransformInteraction resize — it consumes the box the chrome published', () => {
  it('keeps the visible west edge fixed when an asymmetric selection sits under a turned parent', async () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'turned', { x: 500, y: 300, width: 2000, height: 2000 });
    graph.updateComponent('turned', 'transform', { rotation: 37 });
    addRect(
      graph,
      { id: 'wide', x: 100, y: 80, width: 260, height: 70 },
      'turned',
    );
    addRect(
      graph,
      { id: 'tall', x: 340, y: 170, width: 45, height: 210 },
      'turned',
    );
    const selectedIds = new Set(['wide', 'tall']);
    const { ctx } = makeCtx(graph, selectedIds);

    const before = buildSelectionHitGeometry({
      selectedIds,
      graph,
      presence: ctx.presence,
      worldTransformCache: ctx.worldTransformCache,
      viewport: VIEWPORT,
      editingNodeId: null,
      hoveredId: null,
    });
    const east = before.handles.find((handle) => handle.position === 'e')!;
    const heldBefore = before.handles.find(
      (handle) => handle.position === 'w',
    )!;
    const interaction = new TransformInteraction(ctx);
    const grab = { x: east.screenX, y: east.screenY };
    expect(
      interaction.onPointerDown(ptr('pointerdown', grab.x, grab.y), grab, RECT),
    ).toBe(true);
    const target = { x: grab.x + 73, y: grab.y - 11 };
    interaction.onPointerMove(
      ptr('pointermove', target.x, target.y),
      target,
      RECT,
    );
    await interaction.onPointerUp(ptr('pointerup', target.x, target.y));

    const after = buildSelectionHitGeometry({
      selectedIds,
      graph,
      presence: ctx.presence,
      worldTransformCache: new WorldTransformCache(),
      viewport: VIEWPORT,
      editingNodeId: null,
      hoveredId: null,
    });
    const heldAfter = after.handles.find((handle) => handle.position === 'w')!;
    expectPointClose(
      { x: heldAfter.screenX, y: heldAfter.screenY },
      { x: heldBefore.screenX, y: heldBefore.screenY },
      1,
    );
  });

  it('preserves the characterized rotation-only resize policy for a lone sheared element', async () => {
    const graph = createStandaloneSceneGraph();
    addRect(graph, {
      id: 'sheared',
      x: 40,
      y: 70,
      width: 160,
      height: 90,
      rotation: 23,
      skew: 18,
    });
    const selectedIds = new Set(['sheared']);
    const { ctx } = makeCtx(graph, selectedIds);

    await resize(graph, ctx, selectedIds, 'e', { x: 73, y: -11 });

    // Filled from the pre-refactor output: the published parallelogram is
    // bounded in its rotation-only frame before resizing, preserving the
    // established (rather than guessed) skew policy.
    expect(transformOf(graph, 'sheared')).toMatchObject({
      x: 42,
      y: 81,
      width: 214,
      height: 93,
      rotation: 23,
      skew: 23.44814102856492,
    });
  });
});

// ── Authorized modifier policy through the real input route ───────────────────

type ResizeModifierState = 'none' | 'shift' | 'alt' | 'shiftAlt';

// Uniform cases use the closest point on the shared world-box diagonal.
const MODIFIER_EXPECTED: Record<
  ResizeModifierState,
  Record<'a' | 'b', Readonly<RectSpec>>
> = {
  none: {
    a: {
      id: 'a',
      x: 101,
      y: 121,
      width: 148,
      height: 74,
      rotation: 22.844739260931334,
      skew: -0.3113383344931293,
    },
    b: {
      id: 'b',
      x: 245,
      y: 194,
      width: 233,
      height: 137,
      rotation: 22.844739260931334,
      skew: -0.3113383344931293,
    },
  },
  shift: {
    a: {
      id: 'a',
      x: 100,
      y: 121,
      width: 148,
      height: 74,
      rotation: 23.0,
      skew: -0.0,
    },
    b: {
      id: 'b',
      x: 242,
      y: 198,
      width: 233,
      height: 137,
      rotation: 23.0,
      skew: -0.0,
    },
  },
  alt: {
    a: {
      id: 'a',
      x: 22,
      y: 79,
      width: 156,
      height: 77,
      rotation: 22.705722199123517,
      skew: -0.5915039940671107,
    },
    b: {
      id: 'b',
      x: 231,
      y: 186,
      width: 246,
      height: 144,
      rotation: 22.705722199123517,
      skew: -0.5915039940671107,
    },
  },
  shiftAlt: {
    a: {
      id: 'a',
      x: 25,
      y: 75,
      width: 156,
      height: 78,
      rotation: 23.0,
      skew: -0.0,
    },
    b: {
      id: 'b',
      x: 229,
      y: 189,
      width: 245,
      height: 145,
      rotation: 23.0,
      skew: -0.0,
    },
  },
};

const modifierFlags = (state: ResizeModifierState) => ({
  shiftKey: state === 'shift' || state === 'shiftAlt',
  altKey: state === 'alt' || state === 'shiftAlt',
});

function routedPointer(
  type: 'pointerdown' | 'pointermove' | 'pointerup',
  point: Point,
  state: ResizeModifierState,
): PointerEvent {
  return new PointerEvent(type, {
    clientX: point.x,
    clientY: point.y,
    ...modifierFlags(state),
    button: 0,
    buttons: type === 'pointerup' ? 0 : 1,
    pointerId: 17,
    bubbles: true,
  });
}

function physicalModifier(
  type: 'keydown' | 'keyup',
  key: 'Shift' | 'Alt',
  state: ResizeModifierState,
): void {
  window.dispatchEvent(
    new KeyboardEvent(type, {
      key,
      ...modifierFlags(state),
      bubbles: true,
    }),
  );
}

function expectTransformClose(
  actual: Readonly<{
    x: number;
    y: number;
    width: number;
    height: number;
    rotation: number;
    skew?: number;
  }>,
  expected: Readonly<{
    x: number;
    y: number;
    width: number;
    height: number;
    rotation?: number;
    skew?: number;
  }>,
): void {
  expect(actual.x).toBeCloseTo(expected.x, 9);
  expect(actual.y).toBeCloseTo(expected.y, 9);
  expect(actual.width).toBeCloseTo(expected.width, 9);
  expect(actual.height).toBeCloseTo(expected.height, 9);
  expect(actual.rotation).toBeCloseTo(expected.rotation ?? 0, 9);
  expect(actual.skew ?? 0).toBeCloseTo(expected.skew ?? 0, 9);
}

interface RoutedResizeHarness {
  readonly graph: Graph;
  readonly ctx: SharedEngineContext;
  readonly layer: InteractionLayer;
  readonly keyboard: KeyboardEmitter;
  readonly canvas: HTMLCanvasElement;
  readonly grab: Point;
  readonly target: Point;
  preview(id: 'a' | 'b'): ReturnType<typeof transformOf>;
  start(state: ResizeModifierState): void;
  release(state: ResizeModifierState): Promise<void>;
  destroy(): void;
}

function makeRoutedResizeHarness(): RoutedResizeHarness {
  const graph = createStandaloneSceneGraph();
  addFrame(graph, 'f1', { x: 500, y: 300, width: 2000, height: 2000 });
  addFrame(graph, 'f2', { x: 1500, y: 900, width: 2000, height: 2000 });
  addRect(
    graph,
    { id: 'a', x: 100, y: 120, width: 140, height: 70, rotation: 23 },
    'f1',
  );
  addRect(
    graph,
    { id: 'b', x: 180, y: 160, width: 220, height: 130, rotation: 23 },
    'f2',
  );
  const selectedIds = new Set(['a', 'b']);
  const base = makeCtx(graph, selectedIds);
  const listeners = new Set<() => void>();
  Object.assign(base.ctx.state, {
    getActivePageId: () => 'page-1',
    getActiveTool: () => ({ activeTool: 'move', activeSubTool: 'move' }),
    getEditingPathId: () => null,
    setHovered: vi.fn(),
    setDropTargetFrame: vi.fn(),
    setEditingPathId: vi.fn(),
    clearSelection: vi.fn(),
    select: vi.fn(),
    toggleSelect: vi.fn(),
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });

  const canvas = document.createElement('canvas');
  canvas.getBoundingClientRect = () =>
    ({
      left: 0,
      top: 0,
      right: 3000,
      bottom: 2400,
      width: 3000,
      height: 2400,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect;
  const keyboard = new KeyboardEmitter();
  keyboard.start();
  const spatialIndex = new SpatialIndex();
  reconcileSpatialIndex(graph, spatialIndex, new Set(['__all__']));
  Object.assign(base.ctx, {
    canvas,
    keyboard,
    spatialIndex,
    interactionTasks: new InteractionTaskScope(),
  });
  const layer = new InteractionLayer();
  layer.register(new SelectionHandler());
  layer.initAll(base.ctx);
  const grab = eachHandlePoint(graph, base.ctx, selectedIds, 'se')[0]!;
  const target = { x: grab.x + 79, y: grab.y + 43 };

  const preview = (id: 'a' | 'b') => {
    const presence = base.presence.getLocalPresence() as GesturePresence;
    const transform = presence.overrides.get(id)!.transform!;
    const parent = id === 'a' ? { x: 500, y: 300 } : { x: 1500, y: 900 };
    return {
      ...transform,
      x: transform.x - parent.x,
      y: transform.y - parent.y,
    };
  };

  return {
    graph,
    ctx: base.ctx,
    layer,
    keyboard,
    canvas,
    grab,
    target,
    preview,
    start(state) {
      layer.route(routedPointer('pointerdown', grab, state), canvas);
      layer.route(routedPointer('pointermove', target, state), canvas);
    },
    async release(state) {
      layer.route(routedPointer('pointerup', target, state), canvas);
      await base.ctx.interactionTasks.beginReset();
      base.ctx.interactionTasks.endReset();
    },
    destroy() {
      layer.destroy();
      keyboard.destroy();
    },
  };
}

describe('TransformInteraction resize — authorized modifier contract', () => {
  it.each([
    ['none', []],
    ['shift', [['keydown', 'Shift', 'shift']]],
    ['alt', [['keydown', 'Alt', 'alt']]],
    [
      'shiftAlt',
      [
        ['keydown', 'Shift', 'shift'],
        ['keydown', 'Alt', 'shiftAlt'],
      ],
    ],
  ] as const)(
    'commits the exact currently visible %s state for both asymmetric rotated scopes',
    async (state, heldBeforePointerdown) => {
      const harness = makeRoutedResizeHarness();
      try {
        for (const [type, key, physicalState] of heldBeforePointerdown) {
          physicalModifier(type, key, physicalState);
        }
        harness.start(state);
        const visible = {
          a: harness.preview('a'),
          b: harness.preview('b'),
        };
        expectTransformClose(visible.a, MODIFIER_EXPECTED[state].a);
        expectTransformClose(visible.b, MODIFIER_EXPECTED[state].b);

        await harness.release(state);
        expectTransformClose(transformOf(harness.graph, 'a'), visible.a);
        expectTransformClose(transformOf(harness.graph, 'b'), visible.b);
        expect(harness.ctx.presence.getLocalPresence()).toBeNull();
      } finally {
        harness.destroy();
      }
    },
  );

  it.each([
    {
      name: 'none → Shift → Shift+Alt → Alt → none',
      edges: [
        ['keydown', 'Shift', 'shift'],
        ['keydown', 'Alt', 'shiftAlt'],
        ['keyup', 'Shift', 'alt'],
        ['keyup', 'Alt', 'none'],
      ],
    },
    {
      name: 'none → Alt → Shift+Alt → Shift → none',
      edges: [
        ['keydown', 'Alt', 'alt'],
        ['keydown', 'Shift', 'shiftAlt'],
        ['keyup', 'Alt', 'shift'],
        ['keyup', 'Shift', 'none'],
      ],
    },
  ] as const)(
    'recomputes $name immediately at the last pointer and releases to default',
    async ({ edges }) => {
      const harness = makeRoutedResizeHarness();
      try {
        harness.start('none');
        expectTransformClose(harness.preview('a'), MODIFIER_EXPECTED.none.a);
        expectTransformClose(harness.preview('b'), MODIFIER_EXPECTED.none.b);
        for (const [type, key, state] of edges) {
          physicalModifier(type, key, state);
          expectTransformClose(
            harness.preview('a'),
            MODIFIER_EXPECTED[state].a,
          );
          expectTransformClose(
            harness.preview('b'),
            MODIFIER_EXPECTED[state].b,
          );
        }

        const visibleA = harness.preview('a');
        const visibleB = harness.preview('b');
        await harness.release('none');
        expectTransformClose(transformOf(harness.graph, 'a'), visibleA);
        expectTransformClose(transformOf(harness.graph, 'b'), visibleB);
      } finally {
        harness.destroy();
      }
    },
  );
});

describe('TransformInteraction — authored contour resize', () => {
  it('resizes path anchors and relative Bezier handles in preview and commit', async () => {
    const graph = createStandaloneSceneGraph();
    const path = createNode('path', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      path: {
        fillRule: 'evenodd',
        subPaths: [
          {
            closed: true,
            vertices: [
              {
                x: 0,
                y: 0,
                handleIn: null,
                handleOut: { x: 25, y: 10 },
                vertexType: 'straight',
              },
              {
                x: 100,
                y: 100,
                handleIn: { x: -25, y: -10 },
                handleOut: null,
                vertexType: 'straight',
              },
            ],
          },
        ],
      },
    });
    graph.addNode(path);
    const ids = new Set([path.id]);
    const { ctx, commits } = makeCtx(graph, ids);
    const interaction = new TransformInteraction(ctx);
    const start = handlePoint(graph, ctx, ids, 'e');
    const end = { x: start.x + 100, y: start.y };
    try {
      expect(
        interaction.onPointerDown(
          ptr('pointerdown', start.x, start.y),
          start,
          RECT,
        ),
      ).toBe(true);
      interaction.onPointerMove(ptr('pointermove', end.x, end.y), end, RECT);
      expect(graph.getNode(path.id)?.components.path).toEqual(
        path.components.path,
      );
      const preview = projectAuthoredEditNode(
        graph,
        ctx.worldTransformCache,
        path,
        ctx.presence.getLocalPresence(),
      );
      expect(preview.components.transform.width).toBe(200);
      expect(preview.components.path).toEqual({
        fillRule: 'evenodd',
        subPaths: [
          {
            closed: true,
            vertices: [
              {
                x: 0,
                y: 0,
                handleIn: null,
                handleOut: { x: 50, y: 10 },
                vertexType: 'straight',
              },
              {
                x: 200,
                y: 100,
                handleIn: { x: -50, y: -10 },
                handleOut: null,
                vertexType: 'straight',
              },
            ],
          },
        ],
      });
      await interaction.onPointerUp(ptr('pointerup', end.x, end.y));
      expect(graph.getNode(path.id)?.components.path).toEqual(
        preview.components.path,
      );
      expect(graph.getNode(path.id)?.components.transform).toMatchObject({
        x: 0,
        y: 0,
        width: 200,
        height: 100,
        rotation: 0,
      });
      expect(commits).toHaveLength(1);
    } finally {
      interaction.destroy();
      graph.destroy();
    }
  });
});

describe('TransformInteraction — path resize lifecycle', () => {
  it.each([
    { rotation: 0, mirrored: false, grouped: false },
    { rotation: 90, mirrored: false, grouped: false },
    { rotation: 37, mirrored: true, grouped: false },
    { rotation: 0, mirrored: false, grouped: true },
  ])(
    'resizes actual path geometry at $rotation degrees, mirrored=$mirrored, group=$grouped',
    async ({ rotation, mirrored, grouped }) => {
      const graph = createStandaloneSceneGraph();
      const path = createNode('path', {
        transform: {
          x: 0,
          y: 0,
          width: 100,
          height: 100,
          rotation,
          flipHorizontal: mirrored,
        },
        path: {
          fillRule: 'nonzero',
          subPaths: [
            {
              closed: true,
              vertices: [
                {
                  x: 0,
                  y: 0,
                  handleIn: null,
                  handleOut: null,
                  vertexType: 'straight',
                },
                {
                  x: 100,
                  y: 0,
                  handleIn: null,
                  handleOut: null,
                  vertexType: 'straight',
                },
                {
                  x: 100,
                  y: 100,
                  handleIn: null,
                  handleOut: null,
                  vertexType: 'straight',
                },
              ],
            },
          ],
        },
      });
      const group = grouped
        ? createNode('group', {
            transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
          })
        : null;
      if (group) graph.addNode(group);
      graph.addNode(path, group?.id);
      const selectedId = group?.id ?? path.id;
      const ids = new Set([selectedId]);
      const { ctx } = makeCtx(graph, ids);
      const interaction = new TransformInteraction(ctx);
      const start = handlePoint(graph, ctx, ids, 'e');
      const corners = getNodeWorldCorners(graph, selectedId);
      if (!corners) throw new Error('Path selection has no world corners');
      const centre = {
        x: corners.reduce((sum, point) => sum + point.x, 0) / 4,
        y: corners.reduce((sum, point) => sum + point.y, 0) / 4,
      };
      const end = {
        x: start.x + 2 * (start.x - centre.x),
        y: start.y + 2 * (start.y - centre.y),
      };
      try {
        expect(
          interaction.onPointerDown(
            ptr('pointerdown', start.x, start.y),
            start,
            RECT,
          ),
        ).toBe(true);
        interaction.onPointerMove(ptr('pointermove', end.x, end.y), end, RECT);
        await interaction.onPointerUp(ptr('pointerup', end.x, end.y));
        expect(graph.getNode(path.id)?.components.transform.width).toBeCloseTo(
          200,
          6,
        );
        expect(
          graph.getNode(path.id)?.components.path?.subPaths[0]?.vertices[1],
        ).toMatchObject({ x: 200, y: 0 });
      } finally {
        interaction.destroy();
        graph.destroy();
      }
    },
  );

  it.each(['pointercancel', 'pointerup'] as const)(
    'previews successive samples from baseline through %s',
    async (terminal) => {
      const graph = createStandaloneSceneGraph();
      const path = createNode('path', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        path: {
          fillRule: 'nonzero',
          subPaths: [
            {
              closed: false,
              vertices: [
                {
                  x: 0,
                  y: 0,
                  handleIn: null,
                  handleOut: { x: 25, y: 10 },
                  vertexType: 'straight',
                },
                {
                  x: 100,
                  y: 100,
                  handleIn: null,
                  handleOut: null,
                  vertexType: 'straight',
                },
              ],
            },
          ],
        },
      });
      graph.addNode(path);
      const ids = new Set([path.id]);
      const { ctx, commits } = makeCtx(graph, ids);
      const interaction = new TransformInteraction(ctx);
      const start = handlePoint(graph, ctx, ids, 'e');
      try {
        expect(
          interaction.onPointerDown(
            ptr('pointerdown', start.x, start.y),
            start,
            RECT,
          ),
        ).toBe(true);
        for (const offset of [100, 0, 200, 0, 50]) {
          const end = { x: start.x + offset, y: start.y };
          interaction.onPointerMove(ptr('pointermove', end.x, end.y), end, RECT);
          const preview = projectAuthoredEditNode(
            graph,
            ctx.worldTransformCache,
            path,
            ctx.presence.getLocalPresence(),
          );
          expect(preview.components.path?.subPaths[0]?.vertices[1]?.x).toBe(
            100 + offset,
          );
        }
        await interaction.onPointerUp(ptr(terminal, start.x + 50, start.y));
        if (terminal === 'pointercancel') {
          expect(graph.getNode(path.id)?.components.path).toEqual(
            path.components.path,
          );
          expect(graph.getNode(path.id)?.components.transform.width).toBe(100);
          expect(commits).toEqual([]);
        } else {
          expect(
            graph.getNode(path.id)?.components.path?.subPaths[0]?.vertices[1]?.x,
          ).toBe(150);
          expect(graph.getNode(path.id)?.components.transform.width).toBe(150);
          expect(commits).toHaveLength(1);
        }
        expect(ctx.presence.getLocalPresence()).toBeNull();
      } finally {
        interaction.destroy();
        graph.destroy();
      }
    },
  );

});

describe('TransformInteraction — continuous proportional resize', () => {
  it('keeps preview and commit continuous across opposing-axis dominance changes', async () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'frame', { x: -4701, y: 2774, width: 3555, height: 2472 });
    addRect(
      graph,
      { id: 'subject', x: 2520, y: 1630, width: 639, height: 333 },
      'frame',
    );
    const selected = new Set(['subject']);
    const { ctx, presence, commits } = makeCtx(graph, selected);
    const grab = handlePoint(graph, ctx, selected, 'nw');
    const interaction = new TransformInteraction(ctx);
    const flags = { shiftKey: true, ctrlKey: true };
    expect(
      interaction.onPointerDown(
        ptr('pointerdown', grab.x, grab.y, flags),
        grab,
        RECT,
      ),
    ).toBe(true);
    const deltas = [
      { x: -184.48748788450894, y: 100.63289115267344 },
      { x: -188.43315272633208, y: 96.68722631084984 },
      { x: -184.48748788450894, y: 100.63289115267344 },
    ];
    const previews = [];
    for (const delta of deltas) {
      const target = { x: grab.x + delta.x, y: grab.y + delta.y };
      interaction.onPointerMove(
        ptr('pointermove', target.x, target.y, flags),
        target,
        RECT,
      );
      const preview = (
        presence.getLocalPresence() as GesturePresence
      ).overrides.get('subject')!.transform!;
      previews.push(preview);
      // The opposite corner remains fixed; rounding may contribute one pixel.
      expect(preview.x + preview.width).toBeCloseTo(-1542, 0);
      expect(Math.abs(preview.y + preview.height - 4737)).toBeLessThanOrEqual(
        1,
      );
      expect(graph.getNode('subject')!.components.transform!.width).toBe(639);
    }
    expect(Math.abs(previews[1]!.width - previews[0]!.width)).toBeLessThan(6);
    expect(previews[2]).toEqual(previews[0]);
    await interaction.onPointerUp(ptr('pointerup', grab.x, grab.y, flags));
    const committed = graph.getNode('subject')!.components.transform!;
    expect(committed.width).toBe(previews[2]!.width);
    expect(committed.height).toBe(previews[2]!.height);
    expect(commits).toHaveLength(1);
    expect(presence.getLocalPresence()).toBeNull();
  });
});
