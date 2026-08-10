/**
 * TransformInteraction — the SCALE gesture, driven end-to-end through the
 * selection-scope pipeline.
 *
 * A scale used to be a second transform implementation. It is now the resize
 * gesture with two inputs set: its axes are coupled, and its scopes CARRY each
 * member's subtree. Everything else — the matrix, the composition, the shear
 * and mirror read-back, the parent-local patch — is the one pipeline a resize
 * already used.
 *
 * WHAT THE DEEP FIXTURE IS FOR. A carried member's patch is expressed in its own
 * container's space, and that container is being transformed in the same
 * gesture. Composing the matrix into the container's START frame on both sides
 * looks right, is right whenever the matrix's fixed point IS the container's own
 * origin — which is what a plain corner drag produces, and therefore what a
 * fixture written by hand tends to check — and counts the container's own
 * displacement twice everywhere else. Alt anchors the CENTRE instead, so this
 * file holds a point the container's origin is not at, and it nests two levels
 * so the doubling would compound rather than cancel.
 *
 * Everything asserts the COMMITTED graph after `onPointerUp`, in each node's own
 * PARENT-LOCAL space — the space the scope pipeline works in and the commit
 * writes, with no conversion left anywhere between them.
 */
import { describe, it, expect, vi } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { LocalScene } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';
import { WorldTransformCache, type HandlePosition, type Point } from '@repo/engine/geometry';
import type { CanvasStateProvider } from '../../src/types';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import { TransformInteraction } from '../../src/interactions/gestures/TransformInteraction';
import { buildSelectionHitGeometry } from '../../src/interactions/helpers/selectionHitGeometry';

const RECT = { left: 0, top: 0 } as DOMRect;
/** Viewport identity — screen coordinates ARE world coordinates in these tests. */
const VIEWPORT = { x: 0, y: 0, scale: 1 };

type Graph = ReturnType<typeof createStandaloneSceneGraph>;

/** `meta: true` is what makes the drag a SCALE (and, incidentally, bypasses
 *  snapping, which this fixture has no targets for anyway). */
function ptr(type: string, x: number, y: number, mods: { alt?: boolean } = {}): PointerEvent {
  return {
    clientX: x,
    clientY: y,
    shiftKey: false,
    altKey: mods.alt ?? false,
    metaKey: true,
    ctrlKey: false,
    type,
  } as unknown as PointerEvent;
}

function makeCtx(graph: Graph, selectedIds: Set<string>) {
  let lastPresence: unknown = null;
  const commits: string[] = [];

  const state = {
    getGraph: () => graph,
    getSelection: () => ({ selectedIds, hoveredId: null, dropTargetFrameId: null }),
    getViewport: () => VIEWPORT,
    getEditingState: () => ({ nodeId: null }),
    commit: async (label: string, fn: (scene: Graph) => void): Promise<void> => {
      commits.push(label);
      fn(graph);
    },
    commitEphemeral: (write: () => void) => write(),
  } as unknown as CanvasStateProvider;

  const ctx = {
    state,
    localScene: new LocalScene(graph),
    keyboard: { onKeydown: () => () => {}, onKeyup: () => () => {} },
    worldTransformCache: new WorldTransformCache(),
    presence: {
      getLocalPresence: () => lastPresence,
      setLocalPresence: (p: unknown) => {
        lastPresence = p;
      },
    },
    getPlugin: (name: string) =>
      name === 'snap' ? { setGuides: vi.fn(), clearGuides: vi.fn() } : undefined,
  } as unknown as SharedEngineContext;

  return { ctx, commits };
}

/** The world point of the handle the selection chrome ADVERTISES — entering the
 *  gesture anywhere else would compare a box the test invented. */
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

/**
 * A group at (100, 50) sized 100×80, holding a frame at local (10, 20) sized
 * 40×30, holding a rect at local (5, 5) sized 20×10.
 *
 * Nothing here is square, nothing is centred inside anything else, and no two
 * boxes share an origin — a symmetric layout would collapse the candidate
 * answers onto one another and let a misplaced descendant pass.
 */
function nestedScene(): Graph {
  const graph = createStandaloneSceneGraph();
  graph.addNode({
    ...createNode('group', {
      transform: { x: 100, y: 50, width: 100, height: 80, rotation: 0 },
    }),
    id: 'g',
  });
  graph.addNode(
    {
      ...createNode('frame', {
        transform: { x: 10, y: 20, width: 40, height: 30, rotation: 0 },
      }),
      id: 'f',
    },
    'g',
  );
  graph.addNode(
    {
      ...createNode('rect', {
        transform: { x: 5, y: 5, width: 20, height: 10, rotation: 0 },
      }),
      id: 'r',
    },
    'f',
  );
  return graph;
}

const transformOf = (graph: Graph, id: string) => graph.getNode(id)!.components.transform;

function expectPointWithin(
  received: { x: number; y: number },
  expected: { x: number; y: number },
  tolerance = 1,
): void {
  expect(Math.abs(received.x - expected.x)).toBeLessThanOrEqual(tolerance);
  expect(Math.abs(received.y - expected.y)).toBeLessThanOrEqual(tolerance);
}

describe('TransformInteraction scale — the whole subtree rides on one factor', () => {
  /**
   * Hand-derived, and every number lands on a whole pixel so no assertion is
   * absorbing a rounding policy.
   *
   * Alt anchors the CENTRE, so the east handle spends its 50 units on both
   * sides: the box grows by 100 on a start width of 100, a factor of 2. Coupling
   * is uniform because this is a scale, so the untouched Y axis takes the same
   * factor rather than staying at 1. The fixed point is the group's centre
   * (150, 90), which its origin (100, 50) is NOT at — and that gap is exactly
   * what a frozen frame would count twice.
   */
  it('scales a two-level subtree about the Alt anchor, in parent-local space', async () => {
    const graph = nestedScene();
    const selectedIds = new Set(['g']);
    const { ctx, commits } = makeCtx(graph, selectedIds);

    const grab = handlePoint(graph, ctx, selectedIds, 'e');
    expect(grab).toEqual({ x: 200, y: 90 });

    const interaction = new TransformInteraction(ctx);
    expect(interaction.onPointerDown(ptr('pointerdown', grab.x, grab.y, { alt: true }), grab, RECT)).toBe(true);
    const target = { x: grab.x + 50, y: grab.y };
    interaction.onPointerMove(ptr('pointermove', target.x, target.y, { alt: true }), target, RECT);
    await interaction.onPointerUp(ptr('pointerup', target.x, target.y, { alt: true }));

    expect(commits).toEqual(['Scale']);

    // The group: centred on (150, 90) throughout, both sides doubled.
    expect(transformOf(graph, 'g')).toMatchObject({ x: 50, y: 10, width: 200, height: 160 });
    // The frame: its own local offset doubled inside the group's NEW box. Were
    // the group's start frame used on both sides of the composition, its origin
    // would be counted twice and this would land at (-30, -20).
    expect(transformOf(graph, 'f')).toMatchObject({ x: 20, y: 40, width: 80, height: 60 });
    // The rect, two levels down — the doubling would compound here.
    expect(transformOf(graph, 'r')).toMatchObject({ x: 10, y: 10, width: 40, height: 20 });
  });

  it('couples both axes without Shift — that is what makes it a scale', async () => {
    const graph = nestedScene();
    const selectedIds = new Set(['g']);
    const { ctx } = makeCtx(graph, selectedIds);

    const grab = handlePoint(graph, ctx, selectedIds, 'e');
    const interaction = new TransformInteraction(ctx);
    interaction.onPointerDown(ptr('pointerdown', grab.x, grab.y), grab, RECT);
    const target = { x: grab.x + 100, y: grab.y };
    interaction.onPointerMove(ptr('pointermove', target.x, target.y), target, RECT);
    await interaction.onPointerUp(ptr('pointerup', target.x, target.y));

    // The dragged axis holds its far edge (x stays at 100 and the width
    // doubles); the axis the handle does not touch has no edge to hold and grows
    // about its own middle, so the height doubles too and the box rises by 40.
    // A resize would have left the height at 80 — the coupling is the whole
    // difference.
    const box = transformOf(graph, 'g');
    expect(box).toMatchObject({ x: 100, y: 10, width: 200, height: 160 });
  });

  it('uses the largest proportional axis change for a diagonal Cmd-drag', async () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('rect', {
        transform: { x: 1500, y: 2250, width: 300, height: 80, rotation: 0 },
      }),
      id: 'subject',
    });
    const selectedIds = new Set(['subject']);
    const { ctx, commits } = makeCtx(graph, selectedIds);

    const grab = handlePoint(graph, ctx, selectedIds, 'se');
    expect(grab).toEqual({ x: 1800, y: 2330 });
    const interaction = new TransformInteraction(ctx);
    expect(interaction.onPointerDown(ptr('pointerdown', grab.x, grab.y), grab, RECT)).toBe(true);
    const target = { x: grab.x + 60, y: grab.y + 40 };
    interaction.onPointerMove(ptr('pointermove', target.x, target.y), target, RECT);
    await interaction.onPointerUp(ptr('pointerup', target.x, target.y));

    expect(commits).toEqual(['Scale']);
    const result = transformOf(graph, 'subject');
    // The fixture measures the 1.2 X ratio against the 1.5 Y ratio. The larger
    // proportional change drives both axes, matching the external measurement.
    expect(result).toMatchObject({ x: 1500, y: 2250, width: 450, height: 120 });
    expect(result.x + result.width / 2).toBeCloseTo(1725, 9);
    expect(result.y + result.height / 2).toBeCloseTo(2310, 9);
  });

  it('leaves the subtree alone on a plain resize', async () => {
    // The control: same fixture, same handle, no modifier — but a frame
    // constrains its children, so the gesture stays a resize and the carry never
    // happens.
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('frame', {
        transform: { x: 100, y: 50, width: 100, height: 80, rotation: 0 },
      }),
      id: 'outer',
    });
    graph.addNode(
      {
        ...createNode('rect', {
          transform: { x: 10, y: 20, width: 40, height: 30, rotation: 0 },
        }),
        id: 'inner',
      },
      'outer',
    );
    const selectedIds = new Set(['outer']);
    const { ctx, commits } = makeCtx(graph, selectedIds);

    const grab = handlePoint(graph, ctx, selectedIds, 'e');
    const interaction = new TransformInteraction(ctx);
    interaction.onPointerDown(
      { ...ptr('pointerdown', grab.x, grab.y), metaKey: false } as PointerEvent,
      grab,
      RECT,
    );
    const target = { x: grab.x + 100, y: grab.y };
    interaction.onPointerMove(
      { ...ptr('pointermove', target.x, target.y), metaKey: false } as PointerEvent,
      target,
      RECT,
    );
    await interaction.onPointerUp(
      { ...ptr('pointerup', target.x, target.y), metaKey: false } as PointerEvent,
    );

    expect(commits).toEqual(['Resize']);
    expect(transformOf(graph, 'outer')).toMatchObject({ width: 200, height: 80 });
    expect(transformOf(graph, 'inner')).toMatchObject({
      x: 10,
      y: 20,
      width: 40,
      height: 30,
    });
  });

  it('keeps the visible west handle fixed under a turned parent while carrying descendants', async () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('frame', {
        transform: { x: 500, y: 300, width: 2000, height: 2000, rotation: 0 },
      }),
      id: 'turned',
    });
    graph.updateComponent('turned', 'transform', { rotation: 37 });
    graph.addNode({
      ...createNode('group', {
        transform: { x: 100, y: 80, width: 260, height: 150, rotation: 0 },
      }),
      id: 'g',
    }, 'turned');
    graph.addNode({
      ...createNode('rect', {
        transform: { x: 30, y: 25, width: 50, height: 45, rotation: 0 },
      }),
      id: 'r',
    }, 'g');
    const selectedIds = new Set(['g']);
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
    const heldBefore = before.handles.find((handle) => handle.position === 'w')!;
    const interaction = new TransformInteraction(ctx);
    const grab = { x: east.screenX, y: east.screenY };
    expect(interaction.onPointerDown(ptr('pointerdown', grab.x, grab.y), grab, RECT)).toBe(true);
    const target = { x: grab.x + 73, y: grab.y - 11 };
    interaction.onPointerMove(ptr('pointermove', target.x, target.y), target, RECT);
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
    expectPointWithin(
      { x: heldAfter.screenX, y: heldAfter.screenY },
      { x: heldBefore.screenX, y: heldBefore.screenY },
    );
    expect(transformOf(graph, 'r').width).toBeGreaterThan(50);
  });
});
