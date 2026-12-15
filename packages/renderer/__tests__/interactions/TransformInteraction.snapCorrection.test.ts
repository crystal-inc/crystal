import { SnapGuideStore } from '../../src/render-core/chrome/SnapGuideStore';
import { createStagingHarness } from '../core/arrivalStaging/_stagingHarness';
/**
 * TransformInteraction: where a snapped resize actually lands.
 *
 * Snap targets are WORLD boxes and a resize patch is PARENT-LOCAL, so the
 * correction that puts a box on a guide is measured in world space and has to be
 * carried into each scope's own space before it is composed. That conversion is
 * invisible for anything sitting at the page root (the two spaces are the same
 * one) which is exactly why every case here puts the dragged element inside an
 * OFFSET frame. A correction applied in the wrong space would leave the element
 * the right SIZE and move it somewhere nobody dragged it.
 *
 * Assertions read the COMMITTED graph after `onPointerUp`, in the element's own
 * parent-local space.
 */
import { describe, it, expect, vi } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { LocalScene } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';
import {
  WorldTransformCache,
  type HandlePosition,
  type Point,
} from '@repo/engine/geometry';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import { TransformInteraction } from '../../src/interactions/gestures/TransformInteraction';
import { buildSelectionHitGeometry } from '../../src/interactions/helpers/selectionHitGeometry';
import { nodeSelection } from '../_sceneSelection';
import { testCanvasStateProvider } from './_testCanvasStateProvider';

const RECT = { left: 0, top: 0 } as DOMRect;
const VIEWPORT = { x: 0, y: 0, scale: 1 };

type Graph = ReturnType<typeof createStandaloneSceneGraph>;

function ptr(type: string, x: number, y: number, alt = false): PointerEvent {
  return {
    clientX: x,
    clientY: y,
    shiftKey: false,
    altKey: alt,
    metaKey: false,
    ctrlKey: false,
    type,
  } as unknown as PointerEvent;
}

function makeCtx(graph: Graph, selectedIds: Set<string>) {
  let lastPresence: unknown = null;
  const commits: string[] = [];
  const setGuides = vi.fn();
  const clearGuides = vi.fn();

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
  });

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
      name === 'snap' ? { setGuides, clearGuides } : undefined,
  } as unknown as SharedEngineContext;

  return { ctx, commits, setGuides, clearGuides };
}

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
 * A frame OFFSET from the origin, holding one element and, optionally, a
 * sibling to snap against.
 *
 * Local and world differ by (300, 200) throughout, so any confusion between them
 * shows up as a position error of that size rather than as a rounding
 * difference. The element's right edge starts at world 410; the sibling's left
 * edge is at world 433, and the drag below takes the edge to 430: three units
 * short, inside the six-unit threshold.
 */
function offsetFrameScene(
  options: { rotation?: number; target?: boolean } = {},
): Graph {
  const graph = createStandaloneSceneGraph();
  graph.addNode({
    ...createNode('frame', {
      transform: { x: 300, y: 200, width: 400, height: 400, rotation: 0 },
    }),
    id: 'f',
  });
  graph.addNode(
    {
      ...createNode('rect', {
        transform: {
          x: 10,
          y: 10,
          width: 100,
          height: 80,
          rotation: options.rotation ?? 0,
        },
      }),
      id: 'a',
    },
    'f',
  );
  if (options.target !== false) {
    graph.addNode(
      {
        ...createNode('rect', {
          transform: { x: 133, y: 300, width: 20, height: 20, rotation: 0 },
        }),
        id: 'target',
      },
      'f',
    );
  }
  return graph;
}

const transformOf = (graph: Graph, id: string) =>
  graph.getNode(id)!.components.transform;

async function dragEastEdge(
  graph: Graph,
  ctx: SharedEngineContext,
  selectedIds: Set<string>,
  options: { by?: number; alt?: boolean } = {},
) {
  const alt = options.alt ?? false;
  const grab = handlePoint(graph, ctx, selectedIds, 'e');
  const interaction = new TransformInteraction(ctx);
  expect(
    interaction.onPointerDown(
      ptr('pointerdown', grab.x, grab.y, alt),
      grab,
      RECT,
    ),
  ).toBe(true);
  const target = { x: grab.x + (options.by ?? 20), y: grab.y };
  interaction.onPointerMove(
    ptr('pointermove', target.x, target.y, alt),
    target,
    RECT,
  );
  await interaction.onPointerUp(ptr('pointerup', target.x, target.y, alt));
}

describe('TransformInteraction resize snapping: the correction lands in the right space', () => {
  it('removes a resized edge guide at departure even while the pointer is still', async () => {
    const graph = offsetFrameScene();
    const selected = new Set(['a']);
    const { ctx } = makeCtx(graph, selected);
    const harness = createStagingHarness(graph);
    ctx.staging = harness.staging;
    const store = new SnapGuideStore();
    ctx.requestRender = vi.fn();
    const otherPlugin = ctx.getPlugin.bind(ctx);
    vi.spyOn(ctx, 'getPlugin').mockImplementation((name) =>
      name === 'snap' ? store : otherPlugin(name),
    );
    store.init(ctx);
    const grab = handlePoint(graph, ctx, selected, 'e');
    const target = { x: grab.x + 20, y: grab.y };
    const interaction = new TransformInteraction(ctx);
    const move = () =>
      interaction.onPointerMove(
        ptr('pointermove', target.x, target.y),
        target,
        RECT,
      );
    const guideValues = () =>
      store
        .getGuides()
        .filter((g) => g.sourceId === 'target')
        .map((g) => g.value);
    try {
      expect(
        interaction.onPointerDown(
          ptr('pointerdown', grab.x, grab.y),
          grab,
          RECT,
        ),
      ).toBe(true);
      move();
      expect(guideValues()).toContain(433);
      const departure = harness.staging.beginDeparture({
        pageId: 'page',
        rootIds: ['target'],
      });
      expect(guideValues()).toEqual([]);
      move();
      expect(guideValues()).toEqual([]);
      departure.end();
      move();
      expect(guideValues()).toContain(433);
      await interaction.onPointerUp(ptr('pointerup', target.x, target.y));
    } finally {
      store.destroy();
      harness.dispose();
      graph.destroy();
    }
  });

  it('re-snaps, rather than dropping its guide, when the snap source moves mid-resize', async () => {
    const graph = offsetFrameScene();
    const selected = new Set(['a']);
    const { ctx } = makeCtx(graph, selected);
    const store = new SnapGuideStore();
    ctx.requestRender = vi.fn();
    const otherPlugin = ctx.getPlugin.bind(ctx);
    vi.spyOn(ctx, 'getPlugin').mockImplementation((name) =>
      name === 'snap' ? store : otherPlugin(name),
    );
    store.init(ctx);
    const grab = handlePoint(graph, ctx, selected, 'e');
    const target = { x: grab.x + 20, y: grab.y };
    const interaction = new TransformInteraction(ctx);
    const guideValues = () =>
      store
        .getGuides()
        .filter((g) => g.sourceId === 'target')
        .map((g) => g.value);
    try {
      expect(
        interaction.onPointerDown(
          ptr('pointerdown', grab.x, grab.y),
          grab,
          RECT,
        ),
      ).toBe(true);
      interaction.onPointerMove(
        ptr('pointermove', target.x, target.y),
        target,
        RECT,
      );
      expect(guideValues()).toContain(433);
      // A collaborator moves the target 2 px right; the pointer stays still.
      // The edge (dragged to 430) is still within reach of 435.
      graph.updateComponent('target', 'transform', { x: 135 });
      store.update();
      expect(guideValues()).toContain(435);
      await interaction.onPointerUp(ptr('pointerup', target.x, target.y));
      // The commit lands on the moved edge, not the stale snap.
      expect(transformOf(graph, 'a')).toMatchObject({ x: 10, width: 125 });
    } finally {
      store.destroy();
      graph.destroy();
    }
  });

  it('snaps inside an offset frame and clears the guide only while Control bypasses snapping', async () => {
    const graph = offsetFrameScene();
    const selectedIds = new Set(['a']);
    const { ctx, commits, setGuides, clearGuides } = makeCtx(
      graph,
      selectedIds,
    );
    const grab = handlePoint(graph, ctx, selectedIds, 'e');
    const target = { x: grab.x + 20, y: grab.y };
    const interaction = new TransformInteraction(ctx);
    expect(
      interaction.onPointerDown(ptr('pointerdown', grab.x, grab.y), grab, RECT),
    ).toBe(true);
    const move = (
      modifiers: Partial<
        Pick<PointerEvent, 'ctrlKey' | 'metaKey' | 'shiftKey'>
      > = {},
    ) =>
      interaction.onPointerMove(
        { ...ptr('pointermove', target.x, target.y), ...modifiers },
        target,
        RECT,
      );
    const expectGuide = () => {
      expect(setGuides.mock.calls.at(-1)?.[0]).toContainEqual(
        expect.objectContaining({ axis: 'x', value: 433, sourceId: 'target' }),
      );
    };

    move();
    expectGuide();
    expect(clearGuides).not.toHaveBeenCalled();

    setGuides.mockClear();
    move({ ctrlKey: true });
    expect(setGuides).not.toHaveBeenCalled();
    expect(clearGuides).toHaveBeenCalled();

    move({ metaKey: true });
    expectGuide();
    setGuides.mockClear();
    move({ shiftKey: true });
    expectGuide();

    move();
    await interaction.onPointerUp(ptr('pointerup', target.x, target.y));
    expect(commits).toEqual(['Resize']);
    // World 433 is parent-local 133. The right edge lands on the target and
    // the left edge stays at its original local position.
    expect(transformOf(graph, 'a')).toMatchObject({
      x: 10,
      y: 10,
      width: 123,
      height: 80,
    });
  });

  /**
   * The one case where the correction and the gesture hold DIFFERENT points
   * still, which is what makes the composition order observable.
   *
   * Alt anchors the element's centre, so the drag is a scale about it; the snap
   * catches that same centre against a sibling's edge, and moving a point a
   * scale is holding still is a pure TRANSLATION. A translation and a scale do
   * not commute, applying the correction to where the drag left the element
   * (`C · M`, correct) and applying the drag to a pre-corrected element
   * (`M · C`) differ by the drag's own factor times the shift. Every other case
   * has the two sharing a fixed point, where the order cannot be seen at all.
   */
  it('applies the correction to where the drag left the element, not before it', async () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('frame', {
        transform: { x: 300, y: 200, width: 400, height: 400, rotation: 0 },
      }),
      id: 'f',
    });
    graph.addNode(
      {
        ...createNode('rect', {
          transform: { x: 10, y: 10, width: 100, height: 80, rotation: 0 },
        }),
        id: 'a',
      },
      'f',
    );
    // A thin sibling whose left edge sits at world 364: four units from the
    // element's centre at 360, and far from every edge either box has.
    graph.addNode(
      {
        ...createNode('rect', {
          transform: { x: 64, y: 300, width: 2, height: 20, rotation: 0 },
        }),
        id: 'target',
      },
      'f',
    );

    const selectedIds = new Set(['a']);
    const { ctx, commits } = makeCtx(graph, selectedIds);

    // Alt + 50 doubles the box about its centre: local 10..110 becomes -40..160.
    // The centre then shifts +4 onto the sibling's edge, giving -36..164.
    await dragEastEdge(graph, ctx, selectedIds, { by: 50, alt: true });

    expect(commits).toEqual(['Resize']);
    expect(transformOf(graph, 'a')).toMatchObject({ x: -36, width: 200 });
  });

  it('resizes a TURNED element identically whether or not a target is in range', async () => {
    // An axis-aligned correction composed onto a turned box would shear it, so
    // the gesture runs uncorrected: the drag is honoured verbatim. Asserting
    // the EQUALITY of the two runs rather than a number keeps the case about
    // whether the target had any effect, which is the whole question.
    const run = async (target: boolean) => {
      const graph = offsetFrameScene({ rotation: 27, target });
      const selectedIds = new Set(['a']);
      const { ctx, commits, setGuides } = makeCtx(graph, selectedIds);
      await dragEastEdge(graph, ctx, selectedIds);
      expect(commits).toEqual(['Resize']);
      return { box: { ...transformOf(graph, 'a') }, setGuides };
    };

    const withTarget = await run(true);
    const without = await run(false);

    expect(withTarget.box).toEqual(without.box);
    expect(withTarget.box.rotation).toBeCloseTo(27, 9);
    expect(withTarget.box.skew ?? 0).toBeCloseTo(0, 9);
    // Not vacuous: the drag really did resize it.
    expect(withTarget.box.width).not.toBe(100);
    expect(withTarget.setGuides).not.toHaveBeenCalled();
  });
});

// The width is written in whole pixels, so an edge snapped onto a fractional
// line (a target edge at 133.4, or an odd-width target's centre at 210.5)
// lands up to half a pixel off it. It is still the snap the user made, so the
// guide stays.
it.each([
  { case: 'fractional edge', by: 20, guide: 433.4, fractional: true },
  { case: 'odd-width centre', by: 100.7, guide: 510.5, fractional: false },
])(
  'keeps the guide when rectangle precision rounds the snapped edge ($case)',
  async ({ by, guide, fractional }) => {
    const graph = offsetFrameScene({ target: !fractional });
    if (fractional) {
      graph.addNode(
        {
          ...createNode('line', {
            transform: { x: 133.4, y: 300, width: 100, height: 1, rotation: 0 },
          }),
          id: 'target',
        },
        'f',
      );
    } else {
      graph.updateComponent('target', 'transform', { x: 200, width: 21 });
    }
    const selected = new Set(['a']);
    const { ctx, setGuides } = makeCtx(graph, selected);
    const grab = handlePoint(graph, ctx, selected, 'e');
    const interaction = new TransformInteraction(ctx);
    interaction.onPointerDown(ptr('pointerdown', grab.x, grab.y), grab, RECT);
    const target = { x: grab.x + by, y: grab.y };
    interaction.onPointerMove(
      ptr('pointermove', target.x, target.y),
      target,
      RECT,
    );
    const width = (
      ctx.presence.getLocalPresence() as unknown as {
        overrides: Map<string, { transform?: { width: number } }>;
      }
    ).overrides.get('a')?.transform?.width;
    expect(Number.isInteger(width)).toBe(true);
    expect(setGuides).toHaveBeenLastCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          axis: 'x',
          value: guide,
          sourceId: 'target',
        }),
      ]),
      expect.anything(),
    );
    await interaction.onPointerUp(ptr('pointerup', target.x, target.y));
  },
);
