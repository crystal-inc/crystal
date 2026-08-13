/**
 * THE LIVE PREVIEW OF A SHEARING / MIRRORING RESIZE, end to end.
 *
 * A multi-element resize stretches every member along the SELECTION box's axes,
 * so a member sitting at an angle to that box comes out a parallelogram, and
 * dragging a handle past its anchor mirrors it. Both are measured behaviour and
 * both are fields of the transform the gesture commits.
 *
 * This file drives the WHOLE preview wire: the gesture writes its presence
 * override, the presence-modifier bridge resolves that override into the exact
 * `set_modifier_box` call render-core would receive, and a recording sink
 * captures it. Nothing is asserted against an intermediate — the question is
 * what render-core is TOLD, because that is what the user sees during the drag.
 *
 * The gap this closes was invisible to every existing test: the gesture already
 * wrote `skew` and `flipHorizontal` into presence, and the bridge dropped both
 * on the floor. Deleting the two lines that write them left 338 interaction
 * tests green.
 *
 * FIXTURE. Two rectangles at 30° under a frame that is itself offset from the
 * origin, one a square and one a long bar:
 *
 *   - 30°, so the members are NOT aligned with the selection box (at 0° the
 *     stretch could not shear anything and the case would be vacuous);
 *   - NOT 45°, where `sin` and `cos` are equal and a sign error in the shear
 *     lands on the right answer anyway;
 *   - a square and a bar, so the layout is LOPSIDED along the members' shared
 *     frame — a symmetric pair collapses the hull and the members' own frame
 *     onto the same box;
 *   - under a frame at (500, 300), so a preview that forgot to lift the
 *     parent-local patch into world space lands 500/300 out.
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
import { nodeSelection } from '../_sceneSelection';
import { testCanvasStateProvider } from './_testCanvasStateProvider';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import type { GesturePresence } from '../../src/core/PresenceProvider';
import { TransformInteraction } from '../../src/interactions/gestures/TransformInteraction';
import { buildSelectionHitGeometry } from '../../src/interactions/helpers/selectionHitGeometry';
import {
  createPresenceModifierBridge,
  type BaseLocalBox,
  type ModifierSink,
} from '../../src/render-core/preview/PresenceModifierBridge';

const RECT = { left: 0, top: 0 } as DOMRect;
const VIEWPORT = { x: 0, y: 0, scale: 1 };
const DEG = Math.PI / 180;

type Graph = ReturnType<typeof createStandaloneSceneGraph>;

/** One `set_modifier_box` call, exactly as render-core would receive it. */
interface BoxCall {
  id: number;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  skew: number;
  flipHorizontal: boolean;
}

function ptr(type: string, x: number, y: number): PointerEvent {
  return {
    clientX: x,
    clientY: y,
    shiftKey: false,
    altKey: false,
    metaKey: false,
    ctrlKey: false,
    type,
  } as unknown as PointerEvent;
}

function makeCtx(graph: Graph, selectedIds: Set<string>) {
  let lastPresence: GesturePresence | null = null;

  const state = testCanvasStateProvider(graph, {
    getGraph: () => graph,
    getSelection: () => nodeSelection(selectedIds),
    getViewport: () => VIEWPORT,
    getEditingState: () => ({ nodeId: null }),
    commit: async (
      _label: string,
      fn: (scene: Graph) => void,
    ): Promise<void> => {
      fn(graph);
    },
    commitEphemeral: (write: () => void) => write(),
  });

  const presence = {
    getLocalPresence: () => lastPresence,
    setLocalPresence: (p: GesturePresence | null) => {
      lastPresence = p;
    },
  };

  const ctx = {
    state,
    localScene: new LocalScene(graph),
    keyboard: { onKeydown: () => () => {}, onKeyup: () => () => {} },
    worldTransformCache: new WorldTransformCache(),
    presence,
    getPlugin: (name: string) =>
      name === 'snap'
        ? { setGuides: vi.fn(), clearGuides: vi.fn() }
        : undefined,
  } as unknown as SharedEngineContext;

  return { ctx, presence };
}

/**
 * The bridge, wired the way `RenderCoreGraphBinding` wires it in production:
 * ids interned by insertion order, committed local boxes read straight off the
 * graph, and the root as every node's effective parent.
 */
function wireBridge(graph: Graph): {
  apply: (p: GesturePresence | null) => void;
  boxes: BoxCall[];
} {
  const boxes: BoxCall[] = [];
  const interned = new Map<string, number>();
  const sink: ModifierSink = {
    setModifier: () => {},
    setModifierBox: (id, x, y, w, h, rotation, skew, flipHorizontal) =>
      boxes.push({ id, x, y, w, h, rotation, skew, flipHorizontal }),
    setModifierCorner: () => {},
    cleanModifiers: () => {},
  };
  const idResolver = (id: string): number | undefined => {
    if (!interned.has(id)) interned.set(id, interned.size + 1);
    return interned.get(id);
  };
  const baseLocalBox = (id: string): BaseLocalBox | undefined => {
    const node = graph.getNode(id);
    if (!node) return undefined;
    const t = node.components.transform;
    return {
      x: t.x,
      y: t.y,
      width: t.width,
      height: t.height,
      rotation: t.rotation,
      skew: t.skew ?? 0,
      flipHorizontal: t.flipHorizontal ?? false,
    };
  };
  const bridge = createPresenceModifierBridge(sink, idResolver, baseLocalBox);
  return { apply: (p) => bridge.apply(p), boxes };
}

interface RectSpec {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly rotation?: number;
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
        },
      }),
      id: spec.id,
    },
    parentId,
  );
}

function addFrame(
  graph: Graph,
  id: string,
  box: { x: number; y: number; width: number; height: number },
): void {
  graph.addNode({
    ...createNode('frame', { transform: { ...box, rotation: 0 } }),
    id,
  });
}

/** The world point of the handle the selection chrome ADVERTISES. */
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
 * Grab `position`, drag it by `delta`, and return the box calls the bridge
 * emitted for that LIVE frame — before the gesture is released.
 */
function previewDrag(
  graph: Graph,
  ctx: SharedEngineContext,
  presence: { getLocalPresence: () => GesturePresence | null },
  selectedIds: Set<string>,
  position: HandlePosition,
  delta: Point,
): { boxes: BoxCall[]; interaction: TransformInteraction; target: Point } {
  const wired = wireBridge(graph);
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
  wired.apply(presence.getLocalPresence());
  return { boxes: wired.boxes, interaction, target };
}

const transformOf = (graph: Graph, id: string) =>
  graph.getNode(id)!.components.transform;

describe('the live preview of a multi-selection resize carries the shear', () => {
  const ANGLE = 30;
  const ORIGIN = { x: 500, y: 300 };
  /** Hand-derived union of the two turned members, in the frame's space. */
  const HULL = { x: -18.30127, width: 211.961524 };
  const DRAG = 100;
  const MEMBERS: readonly RectSpec[] = [
    { id: 'square', x: 0, y: 0, width: 100, height: 100, rotation: ANGLE },
    { id: 'bar', x: 100, y: 0, width: 20, height: 300, rotation: ANGLE },
  ];

  function seed(graph: Graph): void {
    addFrame(graph, 'f1', { ...ORIGIN, width: 2000, height: 2000 });
    for (const m of MEMBERS) addRect(graph, m, 'f1');
  }

  it('tells render-core the same shear the commit will write', async () => {
    expect(ANGLE % 45).not.toBe(0);
    const graph = createStandaloneSceneGraph();
    seed(graph);
    const selectedIds = new Set(MEMBERS.map((m) => m.id));
    const { ctx, presence } = makeCtx(graph, selectedIds);

    const { boxes, interaction, target } = previewDrag(
      graph,
      ctx,
      presence,
      selectedIds,
      'e',
      { x: DRAG, y: 0 },
    );

    // Closed form for a member turned by `ANGLE` under diag(f, 1) — derived
    // from the two column directions, not by re-running the code under test.
    const f = (HULL.width + DRAG) / HULL.width;
    const sin = Math.sin(ANGLE * DEG);
    const cos = Math.cos(ANGLE * DEG);
    const expectedSkew =
      (Math.atan2(sin, f * cos) - Math.atan2(f * sin, cos)) / DEG;
    expect(expectedSkew).toBeLessThan(-1); // the case is not vacuous

    expect(boxes).toHaveLength(MEMBERS.length);
    for (const call of boxes) {
      expect(call.skew).toBeCloseTo(expectedSkew, 6);
      expect(call.flipHorizontal).toBe(false);
    }

    // AND THE PREVIEW IS THE COMMIT. Releasing here must land the same shear on
    // the document — a preview that agreed with nothing would be no better.
    await interaction.onPointerUp(ptr('pointerup', target.x, target.y));
    for (const m of MEMBERS) {
      expect(transformOf(graph, m.id).skew, m.id).toBeCloseTo(expectedSkew, 6);
    }
  });

  it('tells render-core the mirror the moment the drag passes the anchor', async () => {
    const graph = createStandaloneSceneGraph();
    seed(graph);
    const selectedIds = new Set(MEMBERS.map((m) => m.id));
    const { ctx, presence } = makeCtx(graph, selectedIds);

    // Twice the hull's width to the left of the east handle puts the box on the
    // far side of its west anchor: the factor is negative, so every member is
    // reflected.
    const { boxes, interaction, target } = previewDrag(
      graph,
      ctx,
      presence,
      selectedIds,
      'e',
      { x: -2 * HULL.width, y: 0 },
    );

    expect(boxes).toHaveLength(MEMBERS.length);
    for (const call of boxes) expect(call.flipHorizontal).toBe(true);

    await interaction.onPointerUp(ptr('pointerup', target.x, target.y));
    for (const m of MEMBERS) {
      expect(transformOf(graph, m.id).flipHorizontal, m.id).toBe(true);
    }
  });

  /**
   * A member that arrives ALREADY sheared and mirrored previews the shear the
   * GESTURE produces, not the one it started with. The box override replaces
   * the local box rather than merging into it, so the committed value must not
   * survive underneath — a bridge that only filled the field in when the
   * override happened to carry one would pass the two tests above and still
   * strand a stale parallelogram on screen for the whole drag.
   *
   * The element is turned as well as sheared, so its own box is not aligned
   * with the frame it is stretched in and the gesture genuinely changes the
   * shear rather than leaving it alone.
   */
  it('previews the shear the gesture produces, not the committed one', async () => {
    const graph = createStandaloneSceneGraph();
    addRect(graph, {
      id: 'lone',
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      rotation: ANGLE,
    });
    graph.updateComponent('lone', 'transform', {
      skew: -20,
      flipHorizontal: true,
    });
    const committed = transformOf(graph, 'lone');
    expect(committed.skew).toBe(-20);
    expect(committed.flipHorizontal).toBe(true);

    const selectedIds = new Set(['lone']);
    const { ctx, presence } = makeCtx(graph, selectedIds);
    const { boxes, interaction, target } = previewDrag(
      graph,
      ctx,
      presence,
      selectedIds,
      'e',
      {
        x: DRAG * Math.cos(ANGLE * DEG),
        y: DRAG * Math.sin(ANGLE * DEG),
      },
    );

    expect(boxes).toHaveLength(1);
    const previewed = boxes[0]!;
    // Non-vacuous: the gesture MOVED the shear, so a stale committed value is
    // distinguishable from the live one.
    expect(Math.abs(previewed.skew - -20)).toBeGreaterThan(1);

    // …and the preview is what the commit writes.
    await interaction.onPointerUp(ptr('pointerup', target.x, target.y));
    const after = transformOf(graph, 'lone');
    expect(previewed.skew).toBeCloseTo(after.skew ?? 0, 6);
    expect(previewed.flipHorizontal).toBe(after.flipHorizontal ?? false);
  });
});
