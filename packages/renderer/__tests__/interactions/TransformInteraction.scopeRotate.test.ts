/**
 * TransformInteraction — the ROTATION gesture, driven end-to-end through the
 * selection-scope pipeline.
 *
 * A selection retains SCOPES for parent-local writes, but every scope turns
 * about the shared selection frame centre. Mixed-parent selections therefore
 * rotate as one rigid body, just like a same-parent selection.
 *
 * Everything here asserts the COMMITTED graph after `onPointerUp`, in each
 * member's own PARENT-LOCAL space, and every parent frame sits at a non-zero
 * origin so a patch that stayed in world space cannot pass.
 *
 * PRECISION. A rect's transform write policy snaps `x`/`y` to whole pixels
 * (`transformWritePrecision: 'rounded'`), so a committed centre can only meet an
 * audit value to within half a pixel — the exact arithmetic is pinned at engine
 * level, and what these tests measure is that the GESTURE lands on it. `rotation`
 * is never rounded and is asserted tightly.
 */
import { describe, it, expect, vi } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestSceneGraphsByPage,
} from '@repo/engine/testing';
import { LocalScene } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { effectiveWorldBox } from '../../src/rendering/helpers/effectiveWorldBox';
import { materializeSceneGeometry } from '../../src/systems/SceneGeometryProjection';
import {
  computeCombinedBounds,
  getWorldTransform,
  WorldTransformCache,
  type Point,
} from '@repo/engine/geometry';
import type { CanvasStateProvider } from '../../src/types';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import { TransformInteraction } from '../../src/interactions/gestures/TransformInteraction';
import {
  SelectionRotationSession,
  type RotationStart,
} from '../../src/interactions/SelectionRotationSession';
import { buildSelectionHitGeometry } from '../../src/interactions/helpers/selectionHitGeometry';
import { nodeSelection } from '../_sceneSelection';
import { testCanvasStateProvider } from './_testCanvasStateProvider';
import { rotationControlScreenPoint } from '../../src/interactions/helpers/chromeHitTest';

// ── Frozen audit values ─────────────────────────────────────────────────────
//
// Copied from `packages/engine/__tests__/selection/__goldens__/scopeTransforms.ts`
// (probes R1 and R5) rather than imported: that file is an ENGINE test fixture,
// and a renderer test reaching across into another package's `__tests__` tree is
// the kind of coupling that makes either suite unmovable. Re-measuring the
// reference tool updates both; the header there already says so.
//
// Signs are already converted to our convention (positive = clockwise on a
// y-down canvas), so the reference tool's +30 reads as -30 here.

/** Probe R1: two squares under ONE parent — one scope, one rigid body. */
const R1 = {
  members: [
    { id: 'a', x: 100, y: 100, width: 100, height: 100 },
    { id: 'b', x: 400, y: 100, width: 100, height: 100 },
  ],
  deltaDeg: -30,
  expectedCenters: [
    { id: 'a', x: 170.1, y: 225 },
    { id: 'b', x: 429.9, y: 75 },
  ],
  expectedRotation: -30,
} as const;

/** Probe R5: two members in one parent plus a lone member in another. */
const R5 = {
  scopeA: [
    { id: 'c2', x: 22, y: 150, width: 100, height: 100 },
    { id: 'c', x: 150, y: 150, width: 100, height: 100 },
  ],
  scopeB: [{ id: 'd', x: 150, y: 150, width: 100, height: 100 }],
  deltaDeg: -30,
  expectedRotation: -30,
} as const;

// ── Scaffolding ─────────────────────────────────────────────────────────────

const RECT = { left: 0, top: 0 } as DOMRect;
/** Viewport identity — screen coordinates ARE world coordinates in these tests. */
const VIEWPORT = { x: 0, y: 0, scale: 1 };

/**
 * How far a DISTANCE between two committed centres may sit from the exact
 * answer. Four independently snapped coordinates, half a pixel each, is `√2` in
 * the worst case — a budget worth naming, because a rigid-body violation is
 * measured in tens of units and must not be allowed to hide inside it.
 */
const DISTANCE_SNAP_TOLERANCE = Math.SQRT2;

function ptr(
  type: string,
  x: number,
  y: number,
  mods: { shiftKey?: boolean } = {},
): PointerEvent {
  return {
    clientX: x,
    clientY: y,
    shiftKey: mods.shiftKey ?? false,
    altKey: false,
    metaKey: false,
    ctrlKey: false,
    type,
  } as unknown as PointerEvent;
}

function makeCtx(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
  selectedIds: Set<string>,
) {
  let lastPresence: unknown = null;
  const commits: string[] = [];

  const state = testCanvasStateProvider(graph, {
    getGraph: () => graph,
    getSelection: () => nodeSelection(selectedIds),
    getViewport: () => VIEWPORT,
    getEditingState: () => ({ nodeId: null }),
    commit: async (
      label: string,
      fn: Parameters<CanvasStateProvider['commit']>[1],
    ): Promise<void> => {
      commits.push(label);
      fn(graph, createTestSceneGraphsByPage(graph));
    },
    commitEphemeral: (write: () => void) => write(),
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
    getPlugin: (name: string) =>
      name === 'snap'
        ? { setGuides: vi.fn(), clearGuides: vi.fn() }
        : undefined,
  } as unknown as SharedEngineContext;

  return { ctx, presence, commits, state };
}

interface MemberSpec {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly rotation?: number;
}

/** Add a frame at `origin` holding `members` as parent-local rects. */
function addFrame(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
  frameId: string,
  origin: Point,
  members: readonly MemberSpec[],
  frameRotation = 0,
): void {
  graph.addNode({
    ...createNode('frame', {
      transform: {
        x: origin.x,
        y: origin.y,
        width: 2000,
        height: 2000,
        rotation: frameRotation,
      },
    }),
    id: frameId,
  });
  for (const m of members) {
    graph.addNode(
      {
        ...createNode('rect', {
          transform: {
            x: m.x,
            y: m.y,
            width: m.width,
            height: m.height,
            rotation: m.rotation ?? 0,
          },
        }),
        id: m.id,
      },
      frameId,
    );
  }
}

/**
 * The screen point of the selection's top-left rotation control, plus the world
 * centre the gesture measures its drag angle around.
 *
 * Both come from the SAME geometry the interaction hit-tests, so the gesture is
 * entered exactly the way a user enters it — grabbing the visible control rather
 * than a coordinate the test guessed.
 */
function rotationGrab(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
  ctx: SharedEngineContext,
  selectedIds: Set<string>,
  scopeIndex = 0,
): { point: Point; centre: Point } {
  const geometry = hitGeometry(graph, ctx, selectedIds);
  // One box per scope, four corners each — pick the requested box's.
  const own = geometry.corners.filter((c) => c.scopeIndex === scopeIndex);
  const corner = own[0];
  if (!corner)
    throw new Error(
      `selection advertises no rotation control on scope ${scopeIndex}`,
    );
  // `outX`/`outY` point away from the box centre, and `pos` is the corner, so
  // the centre is recoverable from the corner set the hit test itself uses.
  const opposite = own[2];
  if (!opposite) throw new Error('selection advertises no opposite corner');
  return {
    point: rotationControlScreenPoint(corner),
    centre: {
      x: (corner.pos.x + opposite.pos.x) / 2,
      y: (corner.pos.y + opposite.pos.y) / 2,
    },
  };
}

function hitGeometry(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
  ctx: SharedEngineContext,
  selectedIds: Set<string>,
): ReturnType<typeof buildSelectionHitGeometry> {
  return buildSelectionHitGeometry({
    selectedIds,
    graph,
    presence: ctx.presence,
    worldTransformCache: ctx.worldTransformCache,
    viewport: VIEWPORT,
    editingNodeId: null,
    hoveredId: null,
  });
}

/** Visible world centre, recovered from opposite hit-box corners under identity viewport. */
function visibleScopeWorldCentre(
  geometry: ReturnType<typeof buildSelectionHitGeometry>,
  scopeIndex: number,
): Point {
  const own = geometry.corners.filter(
    (corner) => corner.scopeIndex === scopeIndex,
  );
  const first = own[0];
  const opposite = own[2];
  if (!first || !opposite)
    throw new Error(`scope ${scopeIndex} has no opposite corners`);
  return {
    x: (first.pos.x + opposite.pos.x) / 2,
    y: (first.pos.y + opposite.pos.y) / 2,
  };
}

/** Map the published parent-local pivot without sharing the session's helper. */
function publishedWorldPivot(
  placement: RotationStart['placements'][number],
): Point {
  const { parentWorld } = placement.scope;
  return {
    x:
      parentWorld.a * placement.pivot.x +
      parentWorld.c * placement.pivot.y +
      parentWorld.tx,
    y:
      parentWorld.b * placement.pivot.x +
      parentWorld.d * placement.pivot.y +
      parentWorld.ty,
  };
}

/** The cursor position that turns `grab` by exactly `deltaDeg` about `centre`. */
function cursorAfter(grab: Point, centre: Point, deltaDeg: number): Point {
  const radius = Math.hypot(grab.x - centre.x, grab.y - centre.y);
  const angle =
    Math.atan2(grab.y - centre.y, grab.x - centre.x) +
    (deltaDeg * Math.PI) / 180;
  return {
    x: centre.x + Math.cos(angle) * radius,
    y: centre.y + Math.sin(angle) * radius,
  };
}

/** Run one complete rotation gesture and commit it. */
async function rotate(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
  ctx: SharedEngineContext,
  selectedIds: Set<string>,
  deltaDeg: number,
  mods: { shiftKey?: boolean } = {},
  scopeIndex = 0,
): Promise<void> {
  const grab = rotationGrab(graph, ctx, selectedIds, scopeIndex);
  const interaction = new TransformInteraction(ctx);
  const entered = interaction.onPointerDown(
    ptr('pointerdown', grab.point.x, grab.point.y),
    grab.point,
    RECT,
  );
  expect(entered).toBe(true);
  const target = cursorAfter(grab.point, grab.centre, deltaDeg);
  interaction.onPointerMove(
    ptr('pointermove', target.x, target.y, mods),
    target,
    RECT,
  );
  await interaction.onPointerUp(ptr('pointerup', target.x, target.y, mods));
}

/**
 * Run a rotation through one long-lived interaction/session pair. The control
 * point is always rebuilt from fresh hit geometry, while the cursor sweep is
 * measured about the pivot the session actually published for this gesture.
 */
async function rotateWith(
  interaction: TransformInteraction,
  session: SelectionRotationSession,
  graph: ReturnType<typeof createStandaloneSceneGraph>,
  ctx: SharedEngineContext,
  selectedIds: Set<string>,
  deltaDeg: number,
  scopeIndex = 0,
  mods: { shiftKey?: boolean } = {},
): Promise<void> {
  const geometry = hitGeometry(graph, ctx, selectedIds);
  const own = geometry.corners.filter(
    (corner) => corner.scopeIndex === scopeIndex,
  );
  const corner = own[0];
  if (!corner)
    throw new Error(
      `selection advertises no rotation control on scope ${scopeIndex}`,
    );
  const grab = rotationControlScreenPoint(corner);
  const rotationStart = session.beginRotation(geometry.scopes, scopeIndex);
  if (!rotationStart)
    throw new Error('rotation session rejected fresh selection geometry');

  expect(
    interaction.onPointerDown(ptr('pointerdown', grab.x, grab.y), grab, RECT),
  ).toBe(true);
  const target = cursorAfter(grab, rotationStart.anchorWorldPivot, deltaDeg);
  interaction.onPointerMove(
    ptr('pointermove', target.x, target.y, mods),
    target,
    RECT,
  );
  await interaction.onPointerUp(ptr('pointerup', target.x, target.y, mods));
}

async function resizeEastWith(
  interaction: TransformInteraction,
  graph: ReturnType<typeof createStandaloneSceneGraph>,
  ctx: SharedEngineContext,
  selectedIds: Set<string>,
  dx: number,
  terminalType: 'pointerup' | 'pointercancel' = 'pointerup',
): Promise<void> {
  const geometry = buildSelectionHitGeometry({
    selectedIds,
    graph,
    presence: ctx.presence,
    worldTransformCache: ctx.worldTransformCache,
    viewport: VIEWPORT,
    editingNodeId: null,
    hoveredId: null,
  });
  const handle = geometry.handles.find(
    (candidate) => candidate.scopeIndex === 0 && candidate.position === 'e',
  );
  if (!handle) throw new Error('selection advertises no east resize handle');
  const start = { x: handle.screenX, y: handle.screenY };
  const target = { x: start.x + dx, y: start.y };
  expect(
    interaction.onPointerDown(
      ptr('pointerdown', start.x, start.y),
      start,
      RECT,
    ),
  ).toBe(true);
  interaction.onPointerMove(
    ptr('pointermove', target.x, target.y),
    target,
    RECT,
  );
  await interaction.onPointerUp(ptr(terminalType, target.x, target.y));
}

function observedSession(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
  selectedIds: Set<string>,
): SelectionRotationSession {
  const session = new SelectionRotationSession();
  session.observeSelection(graph, selectedIds);
  return session;
}

function memberTransforms(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
  ids: readonly string[],
) {
  return ids.map((id) => ({
    id,
    transform: structuredClone(graph.getNode(id)!.components.transform),
  }));
}

function expectTransformClose(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
  expected: ReturnType<typeof memberTransforms>,
  positionTolerance: number,
): void {
  for (const member of expected) {
    const actual = graph.getNode(member.id)!.components.transform;
    expect(Math.abs(actual.x - member.transform.x)).toBeLessThanOrEqual(
      positionTolerance,
    );
    expect(Math.abs(actual.y - member.transform.y)).toBeLessThanOrEqual(
      positionTolerance,
    );
    expect(actual.width).toBeCloseTo(member.transform.width, 9);
    expect(actual.height).toBeCloseTo(member.transform.height, 9);
    expect(actual.rotation).toBeCloseTo(member.transform.rotation, 9);
  }
}

/** A committed member's centre, in its PARENT's local space. */
function committedCentre(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
  id: string,
): Point {
  const t = graph.getNode(id)!.components.transform;
  return { x: t.x + t.width / 2, y: t.y + t.height / 2 };
}

// ── Independent geometry, for the oriented-scope case ───────────────────────
//
// Written out here rather than imported so the expectation is derived by
// SEPARATE arithmetic from the code under test. A shared helper would let one
// mistake satisfy both sides.

const DEG = Math.PI / 180;

function turn(p: Point, deg: number): Point {
  const cos = Math.cos(deg * DEG);
  const sin = Math.sin(deg * DEG);
  return { x: p.x * cos - p.y * sin, y: p.x * sin + p.y * cos };
}

/** A member's four corners in parent space — rotation acts about its centre. */
function cornersOf(m: MemberSpec): Point[] {
  const cx = m.x + m.width / 2;
  const cy = m.y + m.height / 2;
  const hw = m.width / 2;
  const hh = m.height / 2;
  return [
    { x: -hw, y: -hh },
    { x: hw, y: -hh },
    { x: hw, y: hh },
    { x: -hw, y: hh },
  ].map((corner) => {
    const spun = turn(corner, m.rotation ?? 0);
    return { x: cx + spun.x, y: cy + spun.y };
  });
}

function boxCentre(points: readonly Point[]): Point {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  return {
    x: (Math.min(...xs) + Math.max(...xs)) / 2,
    y: (Math.min(...ys) + Math.max(...ys)) / 2,
  };
}

/**
 * Centre of the union measured in the members' own frame — the pivot to NOT use.
 *
 * It was the rule until the reference tool was measured on a lopsided selection
 * sharing a rotation (see the header of
 * `packages/engine/__tests__/selection/__goldens__/scopeTransforms.ts`), which
 * showed the selection box staying axis-aligned. Kept because a fixture that
 * cannot name the rejected answer cannot prove it was rejected.
 */
function orientedPivot(
  members: readonly MemberSpec[],
  orientation: number,
): Point {
  const inFrame = members.flatMap(cornersOf).map((p) => turn(p, -orientation));
  return turn(boxCentre(inFrame), orientation);
}

/**
 * Centre of the axis-aligned hull in PARENT space — the box the USER SEES, and
 * the point a rotation turns about.
 */
function axisAlignedPivot(members: readonly MemberSpec[]): Point {
  return boxCentre(members.flatMap(cornersOf));
}

// ── Tests ───────────────────────────────────────────────────────────────────

describe('TransformInteraction rotate — one shared parent is one rigid body', () => {
  it('reproduces the audit values for two members under a common parent', async () => {
    const graph = createStandaloneSceneGraph();
    // The frame sits away from the origin, so a patch that never left world
    // space would land 500/300 off in every assertion below.
    addFrame(graph, 'f1', { x: 500, y: 300 }, R1.members);

    const selectedIds = new Set(R1.members.map((m) => m.id));
    const { ctx, commits } = makeCtx(graph, selectedIds);
    await rotate(graph, ctx, selectedIds, R1.deltaDeg);

    expect(commits).toEqual(['Rotate']);
    for (const expected of R1.expectedCenters) {
      const centre = committedCentre(graph, expected.id);
      expect(centre.x).toBeCloseTo(expected.x, 0);
      expect(centre.y).toBeCloseTo(expected.y, 0);
      expect(
        graph.getNode(expected.id)!.components.transform.rotation,
      ).toBeCloseTo(R1.expectedRotation, 9);
    }

    // The rigid-body invariant: one scope keeps its members' spacing.
    const a = committedCentre(graph, 'a');
    const b = committedCentre(graph, 'b');
    expect(
      Math.abs(Math.hypot(b.x - a.x, b.y - a.y) - 300),
    ).toBeLessThanOrEqual(DISTANCE_SNAP_TOLERANCE);
  });
});

describe('TransformInteraction rotate — a member of a ROTATED frame', () => {
  /**
   * `rotation` on a node is LOCAL to its parent, and a rotation patch is written
   * to the graph without conversion — so a child of a frame turned by 40 degrees
   * must receive the drag angle and nothing else.
   *
   * The path this replaced measured every member in WORLD space and then wrote
   * the result back as if it were local: the frame's own 40 degrees went into the
   * child's field, and its position was un-lifted with a bare translation, which
   * cannot undo an orbit. The element jumped the moment the pointer came up.
   *
   * Every OTHER test in this file sits at an unrotated ancestor, where world and
   * parent space differ by a translation and both spellings agree exactly. This
   * is the only case that can tell them apart, so it is the only thing pinning
   * the improvement.
   *
   * The LIVE PREVIEW is deliberately not asserted: presence lifts a local patch
   * to world with the parent's offset, which is exact only while the ancestors
   * are unrotated. That approximation is shared by every local partial in
   * `TransformInteraction` and is not this test's subject.
   */
  const FRAME_ROTATION = 40;
  const DELTA = -23;

  it('writes the drag angle as the LOCAL rotation, not the world one', async () => {
    expect(FRAME_ROTATION % 45).not.toBe(0);
    const graph = createStandaloneSceneGraph();
    addFrame(
      graph,
      'turned',
      { x: 500, y: 300 },
      [{ id: 'child', x: 100, y: 100, width: 100, height: 100 }],
      FRAME_ROTATION,
    );

    // The frame turns about its own centre, so the child sits a long way from
    // where its local coordinates would put it in world space — a patch that
    // took the world route and came back by subtracting the frame's origin
    // lands hundreds of units out.
    const worldBefore = getWorldTransform(graph, 'child');
    expect(worldBefore.rotation).toBeCloseTo(FRAME_ROTATION, 9);
    expect(
      Math.hypot(worldBefore.x - (500 + 100), worldBefore.y - (300 + 100)),
    ).toBeGreaterThan(500);

    const selectedIds = new Set(['child']);
    const { ctx, commits } = makeCtx(graph, selectedIds);
    await rotate(graph, ctx, selectedIds, DELTA);

    expect(commits).toEqual(['Rotate']);
    const committed = graph.getNode('child')!.components.transform;
    // The LOCAL angle is the drag, with none of the frame's 40 degrees in it.
    expect(committed.rotation).toBeCloseTo(DELTA, 9);
    // A lone member turns about its own centre, so its local box does not move.
    expect(committed.x).toBe(100);
    expect(committed.y).toBe(100);
    // And the visible result is the one the user asked for: the child's world
    // angle moved by exactly the drag.
    expect(getWorldTransform(graph, 'child').rotation).toBeCloseTo(
      (((FRAME_ROTATION + DELTA) % 360) + 360) % 360,
      6,
    );
  });
});

describe('TransformInteraction rotate — the selection is measured once, at the grab', () => {
  /**
   * The scopes are a SNAPSHOT taken when the handle is grabbed, and the gesture
   * measures every frame against it. Nothing the user does moves the committed
   * graph mid-drag (previews live on presence), so the only way it can change
   * underneath is a write the gesture does not own — a collaborator's update, a
   * projection stage. Re-reading then would move the pivot the drag turns about
   * while the drag is in flight, and one pointer position would give a different
   * answer on every frame.
   */
  it('ignores a committed change that lands under it mid-drag', async () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'f1', { x: 500, y: 300 }, R1.members);

    const selectedIds = new Set(R1.members.map((m) => m.id));
    const { ctx } = makeCtx(graph, selectedIds);
    const grab = rotationGrab(graph, ctx, selectedIds);
    const interaction = new TransformInteraction(ctx);
    interaction.onPointerDown(
      ptr('pointerdown', grab.point.x, grab.point.y),
      grab.point,
      RECT,
    );

    // Someone else moves `a` a long way after the grab. The scope was already
    // measured, so both the pivot and `a`'s own start box must stay as they were.
    graph.updateComponent('a', 'transform', { x: -900, y: -900 });

    const target = cursorAfter(grab.point, grab.centre, R1.deltaDeg);
    interaction.onPointerMove(
      ptr('pointermove', target.x, target.y),
      target,
      RECT,
    );
    await interaction.onPointerUp(ptr('pointerup', target.x, target.y));

    for (const expected of R1.expectedCenters) {
      const centre = committedCentre(graph, expected.id);
      expect(centre.x).toBeCloseTo(expected.x, 0);
      expect(centre.y).toBeCloseTo(expected.y, 0);
    }
  });
});

describe('TransformInteraction rotate — the live preview is in world space', () => {
  /**
   * The commit writes each member's PARENT-LOCAL transform, but a presence
   * override is read as the node's effective WORLD placement — that is what
   * makes chrome and remote peers independent of which parent a node currently
   * sits under. A rotation's patches arrive in parent space, so they have to be
   * lifted before they are previewed, or the element would jump to the parent's
   * origin for the duration of the drag and back on release.
   */
  it('previews a member of an offset frame at its world position', async () => {
    const graph = createStandaloneSceneGraph();
    const origin = { x: 500, y: 300 };
    addFrame(graph, 'f1', origin, R1.members);

    const selectedIds = new Set(R1.members.map((m) => m.id));
    const { ctx, presence } = makeCtx(graph, selectedIds);
    const grab = rotationGrab(graph, ctx, selectedIds);
    const interaction = new TransformInteraction(ctx);
    interaction.onPointerDown(
      ptr('pointerdown', grab.point.x, grab.point.y),
      grab.point,
      RECT,
    );
    const target = cursorAfter(grab.point, grab.centre, R1.deltaDeg);
    interaction.onPointerMove(
      ptr('pointermove', target.x, target.y),
      target,
      RECT,
    );

    const preview = (
      presence.getLocalPresence() as {
        overrides: Map<
          string,
          { transform?: { x: number; y: number; rotation: number } }
        >;
      }
    ).overrides.get('a')!.transform!;

    const expected = R1.expectedCenters[0]!;
    expect(preview.x + 50).toBeCloseTo(expected.x + origin.x, 0);
    expect(preview.y + 50).toBeCloseTo(expected.y + origin.y, 0);
    expect(preview.rotation).toBeCloseTo(R1.expectedRotation, 9);

    // …and the commit lands on the same place, so nothing shifts on release.
    await interaction.onPointerUp(ptr('pointerup', target.x, target.y));
    const centre = committedCentre(graph, 'a');
    expect(centre.x + origin.x).toBeCloseTo(preview.x + 50, 9);
    expect(centre.y + origin.y).toBeCloseTo(preview.y + 50, 9);
  });
});

describe('TransformInteraction rotate — one shared pivot across parents', () => {
  it('rotates world centres as one rigid body and commits parent-local coordinates', async () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'f1', { x: 500, y: 300 }, R5.scopeA);
    addFrame(graph, 'f2', { x: 1000, y: 700 }, R5.scopeB);
    const selectedIds = new Set([...R5.scopeA, ...R5.scopeB].map((m) => m.id));
    const { ctx, commits } = makeCtx(graph, selectedIds);
    // Independently measured union: (522,450)..(1250,950).
    const pivot = { x: 886, y: 700 };
    const before = [
      { id: 'c2', centre: { x: 572, y: 500 }, parent: { x: 500, y: 300 } },
      { id: 'c', centre: { x: 700, y: 500 }, parent: { x: 500, y: 300 } },
      { id: 'd', centre: { x: 1200, y: 900 }, parent: { x: 1000, y: 700 } },
    ];
    const geometry = hitGeometry(graph, ctx, selectedIds);
    expect(geometry.corners).toHaveLength(4);
    expect(geometry.handles).toHaveLength(8);
    expect(rotationGrab(graph, ctx, selectedIds).centre).toEqual(pivot);
    await rotate(graph, ctx, selectedIds, R5.deltaDeg);
    expect(commits).toEqual(['Rotate']);
    for (const member of before) {
      const expectedWorld = cursorAfter(member.centre, pivot, R5.deltaDeg);
      const actual = committedCentre(graph, member.id);
      expect(actual.x).toBeCloseTo(expectedWorld.x - member.parent.x, 0);
      expect(actual.y).toBeCloseTo(expectedWorld.y - member.parent.y, 0);
      expect(graph.getNode(member.id)!.components.transform.rotation)
        .toBeCloseTo(R5.expectedRotation, 9);
    }
  });

  it('measures the drag angle about the shared frame, including distant parents', async () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'f1', { x: 500, y: 300 }, [
      { id: 'a', x: 100, y: 100, width: 100, height: 100, rotation: 10 },
    ]);
    addFrame(graph, 'f2', { x: 1600, y: 900 }, [
      { id: 'b', x: 150, y: 150, width: 300, height: 120, rotation: 10 },
    ]);
    const selectedIds = new Set(['a', 'b']);
    const { ctx, commits } = makeCtx(graph, selectedIds);
    await rotate(graph, ctx, selectedIds, 25);
    expect(commits).toEqual(['Rotate']);
    for (const id of selectedIds) {
      expect(graph.getNode(id)!.components.transform.rotation).toBeCloseTo(35, 6);
    }
  });
});

describe('TransformInteraction rotate — the pivot is the box the chrome draws', () => {
  // 37, not 45: at 45 a frame turned the wrong way lands on the SAME point, so a
  // sign mistake in the rejected candidate below would pass. And not 0, where
  // the two candidates coincide by definition.
  const ORIENTATION = 37;
  const DELTA = -23;
  const MEMBERS: readonly MemberSpec[] = [
    { id: 'm1', x: 0, y: 0, width: 200, height: 60, rotation: ORIENTATION },
    { id: 'm2', x: 300, y: 180, width: 60, height: 200, rotation: ORIENTATION },
  ];

  /**
   * The selection box stays AXIS-ALIGNED even when every member shares a
   * rotation — measured in the reference tool, see the header of
   * `packages/engine/__tests__/selection/__goldens__/scopeTransforms.ts`. So the
   * pivot is the centre of the hull, which is also what `computeCombinedBounds`
   * hands the chrome: the gesture and the drawn box agree by construction.
   *
   * The rejected candidate — the union measured in the members' own 37° frame —
   * is computed here too, so the fixture proves the two are far apart rather
   * than assuming it.
   */
  it('turns an oriented selection about its hull centre, not its oriented centre', async () => {
    expect(ORIENTATION % 45).not.toBe(0);
    const hullCentre = axisAlignedPivot(MEMBERS);
    const frameCentre = orientedPivot(MEMBERS, ORIENTATION);
    // The fixture must keep the two candidates apart by much more than the
    // half-pixel the write policy costs, or this test proves nothing.
    expect(
      Math.hypot(hullCentre.x - frameCentre.x, hullCentre.y - frameCentre.y),
    ).toBeGreaterThan(5);

    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'f3', { x: 700, y: 400 }, MEMBERS);

    const selectedIds = new Set(MEMBERS.map((m) => m.id));
    const { ctx } = makeCtx(graph, selectedIds);
    await rotate(graph, ctx, selectedIds, DELTA);

    for (const member of MEMBERS) {
      const start = {
        x: member.x + member.width / 2,
        y: member.y + member.height / 2,
      };
      const spun = turn(
        { x: start.x - hullCentre.x, y: start.y - hullCentre.y },
        DELTA,
      );
      const centre = committedCentre(graph, member.id);
      expect(centre.x).toBeCloseTo(hullCentre.x + spun.x, 0);
      expect(centre.y).toBeCloseTo(hullCentre.y + spun.y, 0);
      expect(
        graph.getNode(member.id)!.components.transform.rotation,
      ).toBeCloseTo(ORIENTATION + DELTA, 9);
    }
  });

  /**
   * The gesture measures its drag angle about the centre of `computeCombinedBounds`
   * — the same box the chrome draws its handles on — and now turns about that
   * same point. Asserting they coincide is what keeps the two from drifting
   * apart again: an oriented pivot paired with an axis-aligned box would leave
   * the selection swinging around a point the user cannot see.
   */
  it('pivots on the centre of the box the selection chrome measures', () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'f3', { x: 700, y: 400 }, MEMBERS);
    const selectedIds = new Set(MEMBERS.map((m) => m.id));

    const drawn = computeCombinedBounds(graph, selectedIds);
    const drawnCentre = {
      x: drawn.x + drawn.width / 2,
      y: drawn.y + drawn.height / 2,
    };
    // `axisAlignedPivot` works in the frame's local space; the chrome's box is
    // in world. An unrotated frame separates them by its origin alone.
    const hullCentre = axisAlignedPivot(MEMBERS);
    expect(drawnCentre.x).toBeCloseTo(hullCentre.x + 700, 9);
    expect(drawnCentre.y).toBeCloseTo(hullCentre.y + 400, 9);
  });
});

describe('TransformInteraction rotate — Shift snaps the ORIENTATION, not the delta', () => {
  /**
   * Probe R3, on the SINGLE-element path. An element already sitting at 7° and
   * nudged by 6° must land on 15°: the snap pulls the resulting orientation onto
   * the grid. Snapping the bare delta instead rounds 6° to 0° and the element
   * does not move at all — a dead zone the user feels as a frozen handle.
   */
  it('a lone element at 7 degrees nudged by 6 with Shift lands on 15', async () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('rect', {
        transform: { x: 100, y: 50, width: 100, height: 80, rotation: 7 },
      }),
      id: 'solo',
    });

    const selectedIds = new Set(['solo']);
    const { ctx, commits } = makeCtx(graph, selectedIds);
    await rotate(graph, ctx, selectedIds, 6, { shiftKey: true });

    expect(commits).toEqual(['Rotate']);
    expect(graph.getNode('solo')!.components.transform.rotation).toBeCloseTo(
      15,
      9,
    );
  });

  /** The same rule with the anchor at 0, where snapping the delta agrees. */
  it('a lone unrotated element nudged by 13 with Shift lands on 15', async () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('rect', {
        transform: { x: 100, y: 50, width: 100, height: 80, rotation: 0 },
      }),
      id: 'solo',
    });

    const selectedIds = new Set(['solo']);
    const { ctx } = makeCtx(graph, selectedIds);
    await rotate(graph, ctx, selectedIds, 13, { shiftKey: true });

    expect(graph.getNode('solo')!.components.transform.rotation).toBeCloseTo(
      15,
      9,
    );
  });

  it('snaps the shared control from its anchor and preserves relative orientations', async () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'f2', { x: 500, y: 300 }, [
      { id: 'c', x: 100, y: 100, width: 100, height: 100, rotation: 22 },
    ]);
    addFrame(graph, 'f3', { x: 1200, y: 300 }, [
      { id: 'd', x: 100, y: 100, width: 100, height: 100, rotation: 23 },
    ]);

    const selectedIds = new Set(['c', 'd']);
    const { ctx } = makeCtx(graph, selectedIds);
    // The shared control uses the first scope as the snap anchor: 22 + 4
    // snaps to 30, while the other member retains its one-degree offset.
    await rotate(graph, ctx, selectedIds, 4, { shiftKey: true });

    expect(graph.getNode('d')!.components.transform.rotation).toBeCloseTo(
      31,
      9,
    );
    expect(graph.getNode('c')!.components.transform.rotation).toBeCloseTo(
      30,
      9,
    );
  });

  /**
   * The snapped delta comes from the ANCHOR and is shared: a second scope keeps
   * whatever offset it had rather than being pulled onto the grid itself.
   */
  it('shares the anchor-derived delta with every other scope', async () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'f1', { x: 500, y: 300 }, [
      { id: 'anchor', x: 100, y: 100, width: 100, height: 100, rotation: 7 },
    ]);
    addFrame(graph, 'f2', { x: 1200, y: 300 }, [
      { id: 'other', x: 100, y: 100, width: 100, height: 100, rotation: 20 },
    ]);

    // Insertion order decides the anchor: `anchor` is selected first, so its
    // scope leads.
    const selectedIds = new Set(['anchor', 'other']);
    const { ctx } = makeCtx(graph, selectedIds);
    await rotate(graph, ctx, selectedIds, 6, { shiftKey: true });

    // 7 + 6 snaps to 15, a delta of 8 — which `other` receives verbatim.
    expect(graph.getNode('anchor')!.components.transform.rotation).toBeCloseTo(
      15,
      9,
    );
    expect(graph.getNode('other')!.components.transform.rotation).toBeCloseTo(
      28,
      9,
    );
  });
});

describe('TransformInteraction rotate — selection-scoped pivot continuation', () => {
  const MEMBERS = [
    { id: 'left', x: 17, y: 29, width: 181, height: 53, rotation: 11 },
    {
      id: 'lower-right',
      x: 307,
      y: 173,
      width: 67,
      height: 211,
      rotation: -19,
    },
  ] as const;
  const IDS = MEMBERS.map(({ id }) => id);

  function fixture() {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'lopsided-parent', { x: 613, y: 347 }, MEMBERS, 23);
    const selectedIds = new Set(IDS);
    const { ctx, state } = makeCtx(graph, selectedIds);
    return { graph, selectedIds, ctx, state };
  }

  function runner(
    harness = fixture(),
    session = observedSession(harness.graph, harness.selectedIds),
  ) {
    return {
      harness,
      session,
      interaction: new TransformInteraction(harness.ctx, session),
    };
  }

  async function turn(
    run: ReturnType<typeof runner>,
    deltaDeg: number,
    scopeIndex = 0,
  ): Promise<void> {
    const { harness, interaction, session } = run;
    await rotateWith(
      interaction,
      session,
      harness.graph,
      harness.ctx,
      harness.selectedIds,
      deltaDeg,
      scopeIndex,
    );
  }

  async function resize(
    run: ReturnType<typeof runner>,
    dx: number,
    terminalType: 'pointerup' | 'pointercancel' = 'pointerup',
  ): Promise<void> {
    const { harness, interaction } = run;
    await resizeEastWith(
      interaction,
      harness.graph,
      harness.ctx,
      harness.selectedIds,
      dx,
      terminalType,
    );
  }

  it('proves the lopsided fixture drifts when each gesture starts a fresh session', async () => {
    const harness = fixture();
    const { graph } = harness;
    const initial = memberTransforms(graph, IDS);

    await turn(runner(harness), 37);
    await turn(runner(harness), -37);

    const drift = IDS.map((id, index) => {
      const actual = graph.getNode(id)!.components.transform;
      const before = initial[index]!.transform;
      return Math.hypot(actual.x - before.x, actual.y - before.y);
    });
    expect(Math.max(...drift)).toBeGreaterThan(5);
  });

  it('single element remains stable without needing continuation', async () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('rect', {
        transform: {
          x: 117,
          y: -83,
          width: 181,
          height: 53,
          rotation: 11,
          skew: -17,
        },
      }),
      id: 'solo',
    });
    const selectedIds = new Set(['solo']);
    const { ctx } = makeCtx(graph, selectedIds);
    const initial = memberTransforms(graph, ['solo']);

    // Each helper call creates a fresh gesture/session. A single element's box
    // centre is its own centre, so it does not need cross-gesture continuation.
    await rotate(graph, ctx, selectedIds, 37);
    await rotate(graph, ctx, selectedIds, -37);

    expectTransformClose(graph, initial, 1);
  });

  it('asymmetric multi-selection roundtrips +theta then -theta', async () => {
    const harness = fixture();
    const { graph } = harness;
    const initial = memberTransforms(graph, IDS);
    const run = runner(harness);

    await turn(run, 37);
    await turn(run, -37);

    expectTransformClose(graph, initial, 1);
  });

  it('keeps a nested child scope continuation when its selected parent rotates', async () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'selected-parent', { x: 613, y: 347 }, MEMBERS, 23);
    const selectedIds = new Set(['selected-parent', ...IDS]);
    const { ctx, state } = makeCtx(graph, selectedIds);
    const initial = memberTransforms(graph, [...IDS, 'selected-parent']);
    const session = observedSession(graph, selectedIds);
    const interaction = new TransformInteraction(ctx, session);

    let commitApplied!: () => void;
    let releaseCommit!: () => void;
    const applied = new Promise<void>((resolve) => {
      commitApplied = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      releaseCommit = resolve;
    });
    const immediateCommit = state.commit;
    state.commit = async (_label, finalize) => {
      finalize(graph, createTestSceneGraphsByPage(graph));
      commitApplied();
      await gate;
    };

    const firstTurn = rotateWith(
      interaction,
      session,
      graph,
      ctx,
      selectedIds,
      37,
    );
    await applied;
    releaseCommit();
    await firstTurn;
    state.commit = immediateCommit;

    await rotateWith(interaction, session, graph, ctx, selectedIds, -37);

    expectTransformClose(graph, initial, 1);
  });

  it('deselect and reselect derives a new pivot from the current box', async () => {
    const harness = fixture();
    const { graph, selectedIds } = harness;
    const initial = memberTransforms(graph, IDS);
    const run = runner(harness);

    await turn(run, 37);
    selectedIds.clear();
    run.session.observeSelection(graph, selectedIds);
    for (const id of IDS) selectedIds.add(id);
    run.session.observeSelection(graph, selectedIds);
    await turn(run, -37);

    const drift = IDS.map((id, index) => {
      const actual = graph.getNode(id)!.components.transform;
      const before = initial[index]!.transform;
      return Math.hypot(actual.x - before.x, actual.y - before.y);
    });
    expect(Math.max(...drift)).toBeGreaterThan(5);
  });

  it('a panel-style committed transform invalidates without a manual reset', async () => {
    const persisted = fixture();
    const fresh = fixture();
    const persistedRun = runner(persisted);

    await turn(persistedRun, 37);
    await turn(runner(fresh), 37);
    for (const graph of [persisted.graph, fresh.graph]) {
      const transform = graph.getNode('left')!.components.transform;
      graph.updateComponent('left', 'transform', {
        x: transform.x + 43,
        width: transform.width + 17,
      });
    }

    await turn(persistedRun, -19);
    await turn(runner(fresh), -19);

    expectTransformClose(
      persisted.graph,
      memberTransforms(fresh.graph, IDS),
      0,
    );
  });

  it('move or resize between rotations derives a new pivot', async () => {
    const persisted = fixture();
    const fresh = fixture();
    const persistedRun = runner(persisted);
    const freshFirstRun = runner(fresh);

    await turn(persistedRun, 37);
    await turn(freshFirstRun, 37);
    await resize(persistedRun, 47);
    await resize(freshFirstRun, 47);

    await turn(persistedRun, -21);
    await turn(runner(fresh), -21);

    expectTransformClose(
      persisted.graph,
      memberTransforms(fresh.graph, IDS),
      0,
    );
  });

  it('cancelled move or resize preserves the rotation pivot', async () => {
    const cancelled = fixture();
    const control = fixture();
    const cancelledRun = runner(cancelled);
    const controlRun = runner(control);

    await turn(cancelledRun, 37);
    await turn(controlRun, 37);
    await resize(cancelledRun, 83, 'pointercancel');

    await turn(cancelledRun, -37);
    await turn(controlRun, -37);

    expectTransformClose(
      cancelled.graph,
      memberTransforms(control.graph, IDS),
      0,
    );
  });

  it('a fill-only committed edit preserves the pivot', async () => {
    const edited = fixture();
    const control = fixture();
    const editedRun = runner(edited);
    const controlRun = runner(control);

    await turn(editedRun, 37);
    await turn(controlRun, 37);
    expect(
      edited.graph.getNode('left')!.components.fills!.fills.length,
    ).toBeGreaterThan(0);
    edited.graph.updateCollectionItem(
      'left',
      'fills',
      edited.graph.getNode('left')!.components.fills!.fills[0]!.referenceId!,
      { opacity: 0.37 },
    );

    await turn(editedRun, -37);
    await turn(controlRun, -37);

    expectTransformClose(edited.graph, memberTransforms(control.graph, IDS), 0);
  });

  it('retains one shared world pivot across parent-local scopes and snapped gestures', async () => {
    const graph = createStandaloneSceneGraph();
    addFrame(
      graph,
      'first-parent',
      { x: 300, y: 200 },
      [
        { id: 'first-a', x: 17, y: 29, width: 181, height: 53, rotation: 22 },
        { id: 'first-b', x: 317, y: 181, width: 49, height: 167, rotation: 22 },
      ],
      17,
    );
    addFrame(
      graph,
      'second-parent',
      { x: 1100, y: 730 },
      [{ id: 'second', x: 307, y: 173, width: 67, height: 211, rotation: 23 }],
      -13,
    );
    const selectedIds = new Set(['first-a', 'first-b', 'second']);
    const { ctx } = makeCtx(graph, selectedIds);
    const session = observedSession(graph, selectedIds);
    const interaction = new TransformInteraction(ctx, session);

    const firstGeometry = hitGeometry(graph, ctx, selectedIds);
    const firstStart = session.beginRotation(firstGeometry.scopes, 0)!;
    const storedWorldPivots = new Map(
      firstStart.placements.map((placement) => [
        placement.scope.parentId,
        publishedWorldPivot(placement),
      ]),
    );

    const pivots = [...storedWorldPivots.values()];
    expect(pivots[0]!.x).toBeCloseTo(pivots[1]!.x, 9);
    expect(pivots[0]!.y).toBeCloseTo(pivots[1]!.y, 9);
    await rotateWith(interaction, session, graph, ctx, selectedIds, 5, 0);

    const changedGeometry = hitGeometry(graph, ctx, selectedIds);
    const freshFirstCentre = visibleScopeWorldCentre(changedGeometry, 0);
    const storedFirstPivot = storedWorldPivots.get('first-parent')!;
    expect(
      Math.hypot(
        freshFirstCentre.x - storedFirstPivot.x,
        freshFirstCentre.y - storedFirstPivot.y,
      ),
    ).toBeGreaterThan(1);

    const anchorChangedStart = session.beginRotation(
      changedGeometry.scopes,
      1,
    )!;
    for (const placement of anchorChangedStart.placements) {
      const expected = storedWorldPivots.get(placement.scope.parentId)!;
      const actual = publishedWorldPivot(placement);
      expect(actual.x).toBeCloseTo(expected.x, 9);
      expect(actual.y).toBeCloseTo(expected.y, 9);
    }
    const secondScopePivot = storedWorldPivots.get('second-parent')!;
    expect(anchorChangedStart.anchorWorldPivot.x).toBeCloseTo(
      secondScopePivot.x,
      9,
    );
    expect(anchorChangedStart.anchorWorldPivot.y).toBeCloseTo(
      secondScopePivot.y,
      9,
    );

    await rotateWith(interaction, session, graph, ctx, selectedIds, 6, 0, {
      shiftKey: true,
    });

    // The shared control retains the first scope's snap anchor: 22 + 5 + 6
    // rounds to 30. The second scope keeps its one-degree relative offset.
    expect(graph.getNode('first-a')!.components.transform.rotation).toBeCloseTo(
      30,
      9,
    );
    expect(graph.getNode('first-b')!.components.transform.rotation).toBeCloseTo(
      30,
      9,
    );
    expect(graph.getNode('second')!.components.transform.rotation).toBeCloseTo(
      31,
      9,
    );
  });

  it('rotated and sheared parents use one box/pivot conversion', () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'affine-parent', { x: 613, y: 347 }, MEMBERS, 27);
    graph.updateComponent('affine-parent', 'transform', { skew: -18 });
    const selectedIds = new Set(IDS);
    const { ctx } = makeCtx(graph, selectedIds);
    const session = observedSession(graph, selectedIds);
    const geometry = hitGeometry(graph, ctx, selectedIds);
    const visibleCentre = visibleScopeWorldCentre(geometry, 0);
    const start = session.beginRotation(geometry.scopes, 0)!;
    const worldPivot = publishedWorldPivot(start.placements[0]!);

    expect(start.anchorWorldPivot.x).toBeCloseTo(visibleCentre.x, 9);
    expect(start.anchorWorldPivot.y).toBeCloseTo(visibleCentre.y, 9);
    expect(worldPivot.x).toBeCloseTo(visibleCentre.x, 9);
    expect(worldPivot.y).toBeCloseTo(visibleCentre.y, 9);
  });

  it('rotated and sheared parent roundtrips around its stored pivot', async () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'affine-parent', { x: 613, y: 347 }, MEMBERS, 27);
    graph.updateComponent('affine-parent', 'transform', { skew: -18 });
    const selectedIds = new Set(IDS);
    const { ctx } = makeCtx(graph, selectedIds);
    const initial = memberTransforms(graph, IDS);
    const session = observedSession(graph, selectedIds);
    const interaction = new TransformInteraction(ctx, session);

    await rotateWith(interaction, session, graph, ctx, selectedIds, 31);
    await rotateWith(interaction, session, graph, ctx, selectedIds, -31);

    expectTransformClose(graph, initial, 1);
  });

  it('mirrored parent keeps the existing angle-direction policy', async () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'mirrored-parent', { x: 613, y: 347 }, [MEMBERS[0]], 27);
    graph.updateComponent('mirrored-parent', 'transform', {
      flipHorizontal: true,
      skew: -18,
    });
    const selectedIds = new Set(['left']);
    const { ctx } = makeCtx(graph, selectedIds);

    await rotate(graph, ctx, selectedIds, 13);

    // The established policy applies the world cursor delta verbatim in the
    // parent's local space, even though reflection reverses its world direction.
    expect(graph.getNode('left')!.components.transform.rotation).toBeCloseTo(
      24,
      9,
    );
  });

  it('does not continue from a pivot when member geometry changed before the queued rotate commit', async () => {
    const persisted = fixture();
    const persistedRun = runner(persisted);
    const geometry = buildSelectionHitGeometry({
      selectedIds: persisted.selectedIds,
      graph: persisted.graph,
      presence: persisted.ctx.presence,
      worldTransformCache: persisted.ctx.worldTransformCache,
      viewport: VIEWPORT,
      editingNodeId: null,
      hoveredId: null,
    });
    const corner = geometry.corners.find(({ scopeIndex }) => scopeIndex === 0)!;
    const grab = rotationControlScreenPoint(corner);
    const start = persistedRun.session.beginRotation(geometry.scopes, 0)!;
    const target = cursorAfter(grab, start.anchorWorldPivot, 37);
    let commitEntered!: () => void;
    let releaseCommit!: () => void;
    const entered = new Promise<void>((resolve) => {
      commitEntered = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      releaseCommit = resolve;
    });
    persisted.state.commit = async (_label, finalize) => {
      commitEntered();
      await gate;
      finalize(persisted.graph, createTestSceneGraphsByPage(persisted.graph));
    };

    expect(
      persistedRun.interaction.onPointerDown(
        ptr('pointerdown', grab.x, grab.y),
        grab,
        RECT,
      ),
    ).toBe(true);
    persistedRun.interaction.onPointerMove(
      ptr('pointermove', target.x, target.y),
      target,
      RECT,
    );
    const pendingCommit = persistedRun.interaction.onPointerUp(
      ptr('pointerup', target.x, target.y),
    );
    await entered;
    const concurrent = persisted.graph.getNode('left')!.components.transform;
    persisted.graph.updateComponent('left', 'transform', {
      width: concurrent.width + 41,
    });
    releaseCommit();
    await pendingCommit;

    const fresh = fixture();
    for (const id of IDS) {
      fresh.graph.updateComponent(
        id,
        'transform',
        structuredClone(persisted.graph.getNode(id)!.components.transform),
      );
    }
    await turn(persistedRun, -19);
    await turn(runner(fresh), -19);

    expectTransformClose(
      persisted.graph,
      memberTransforms(fresh.graph, IDS),
      0,
    );
  });

  it('does not publish a continuation when parent geometry changes after the rotate write', async () => {
    const persisted = fixture();
    const persistedRun = runner(persisted);
    const geometry = buildSelectionHitGeometry({
      selectedIds: persisted.selectedIds,
      graph: persisted.graph,
      presence: persisted.ctx.presence,
      worldTransformCache: persisted.ctx.worldTransformCache,
      viewport: VIEWPORT,
      editingNodeId: null,
      hoveredId: null,
    });
    const corner = geometry.corners.find(({ scopeIndex }) => scopeIndex === 0)!;
    const grab = rotationControlScreenPoint(corner);
    const start = persistedRun.session.beginRotation(geometry.scopes, 0)!;
    const target = cursorAfter(grab, start.anchorWorldPivot, 37);
    let commitApplied!: () => void;
    let releaseCommit!: () => void;
    const applied = new Promise<void>((resolve) => {
      commitApplied = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      releaseCommit = resolve;
    });
    persisted.state.commit = async (_label, finalize) => {
      finalize(persisted.graph, createTestSceneGraphsByPage(persisted.graph));
      commitApplied();
      await gate;
    };

    expect(
      persistedRun.interaction.onPointerDown(
        ptr('pointerdown', grab.x, grab.y),
        grab,
        RECT,
      ),
    ).toBe(true);
    persistedRun.interaction.onPointerMove(
      ptr('pointermove', target.x, target.y),
      target,
      RECT,
    );
    const pendingCommit = persistedRun.interaction.onPointerUp(
      ptr('pointerup', target.x, target.y),
    );
    await applied;
    const parent =
      persisted.graph.getNode('lopsided-parent')!.components.transform;
    persisted.graph.updateComponent('lopsided-parent', 'transform', {
      x: parent.x + 109,
      rotation: parent.rotation - 31,
      skew: 14,
    });
    releaseCommit();
    await pendingCommit;

    const fresh = fixture();
    fresh.graph.updateComponent(
      'lopsided-parent',
      'transform',
      structuredClone(
        persisted.graph.getNode('lopsided-parent')!.components.transform,
      ),
    );
    for (const id of IDS) {
      fresh.graph.updateComponent(
        id,
        'transform',
        structuredClone(persisted.graph.getNode(id)!.components.transform),
      );
    }
    await turn(persistedRun, -19);
    await turn(runner(fresh), -19);

    expectTransformClose(
      persisted.graph,
      memberTransforms(fresh.graph, IDS),
      0,
    );
  });

  it('stale async commit cannot alter a new selection session', async () => {
    const pending = fixture();
    const { graph, selectedIds, ctx, state } = pending;
    const session = observedSession(graph, selectedIds);
    const interaction = new TransformInteraction(ctx, session);
    const geometry = buildSelectionHitGeometry({
      selectedIds,
      graph,
      presence: ctx.presence,
      worldTransformCache: ctx.worldTransformCache,
      viewport: VIEWPORT,
      editingNodeId: null,
      hoveredId: null,
    });
    const corner = geometry.corners.find(({ scopeIndex }) => scopeIndex === 0)!;
    const grab = rotationControlScreenPoint(corner);
    const oldStart = session.beginRotation(geometry.scopes, 0)!;
    const target = cursorAfter(grab, oldStart.anchorWorldPivot, 37);

    let releaseCommit!: () => void;
    const commitGate = new Promise<void>((resolve) => {
      releaseCommit = resolve;
    });
    state.commit = async (_label, finalize) => {
      await commitGate;
      finalize(graph, createTestSceneGraphsByPage(graph));
    };
    expect(
      interaction.onPointerDown(ptr('pointerdown', grab.x, grab.y), grab, RECT),
    ).toBe(true);
    interaction.onPointerMove(
      ptr('pointermove', target.x, target.y),
      target,
      RECT,
    );
    const pendingCommit = interaction.onPointerUp(
      ptr('pointerup', target.x, target.y),
    );
    await Promise.resolve();

    selectedIds.clear();
    session.observeSelection(graph, selectedIds);
    for (const id of IDS) selectedIds.add(id);
    session.observeSelection(graph, selectedIds);
    for (const id of IDS) {
      const transform = graph.getNode(id)!.components.transform;
      graph.updateComponent(id, 'transform', {
        x: transform.x + 137,
        y: transform.y - 61,
      });
    }
    const changedGeometry = buildSelectionHitGeometry({
      selectedIds,
      graph,
      presence: ctx.presence,
      worldTransformCache: ctx.worldTransformCache,
      viewport: VIEWPORT,
      editingNodeId: null,
      hoveredId: null,
    });
    expect(session.beginRotation(changedGeometry.scopes, 0)).not.toBeNull();

    releaseCommit();
    await pendingCommit;

    const fresh = fixture();
    for (const id of IDS) {
      fresh.graph.updateComponent(
        id,
        'transform',
        structuredClone(graph.getNode(id)!.components.transform),
      );
    }
    const freshSession = observedSession(fresh.graph, fresh.selectedIds);
    await rotateWith(interaction, session, graph, ctx, selectedIds, -19);
    await rotateWith(
      new TransformInteraction(fresh.ctx, freshSession),
      freshSession,
      fresh.graph,
      fresh.ctx,
      fresh.selectedIds,
      -19,
    );

    expectTransformClose(graph, memberTransforms(fresh.graph, IDS), 0);
  });
});

describe('TransformInteraction rotate — dependent layout preview', () => {
  it.each(['hug', 'component-set'] as const)(
    'updates the %s parent background while its Auto Layout child rotates',
    async (kind) => {
      const graph = createStandaloneSceneGraph();
      const parent = createNode('frame', {
        transform: {
          x: 100,
          y: 200,
          width: kind === 'hug' ? 100 : 240,
          height: kind === 'hug' ? 40 : 80,
          rotation: 0,
        },
        ...(kind === 'component-set'
          ? {
              componentSet: {
                defaultVariantId: 'rotating-child',
                variantAxes: [],
              },
            }
          : {}),
        children: {
          clipContent: false,
          ...(kind === 'hug'
            ? {
                flexLayout: {
                  ...DEFAULT_FLEX_LAYOUT,
                  direction: 'horizontal',
                  distribution: { mode: 'packed', gap: 0 },
                  padding: { top: 0, right: 0, bottom: 0, left: 0 },
                  sizing: { horizontal: 'hug', vertical: 'hug' },
                },
              }
            : {}),
        },
      });
      const child = createNode('frame', {
        transform: {
          x: kind === 'hug' ? 0 : 20,
          y: kind === 'hug' ? 0 : 20,
          width: 100,
          height: 40,
          rotation: 0,
        },
        ...(kind === 'component-set'
          ? { componentVariant: { coordinates: {} } }
          : {}),
        children: {
          clipContent: false,
          flexLayout: {
            ...DEFAULT_FLEX_LAYOUT,
            direction: 'horizontal',
            distribution: { mode: 'packed', gap: 0 },
            padding: { top: 0, right: 0, bottom: 0, left: 0 },
            sizing: { horizontal: 'fixed', vertical: 'fixed' },
          },
        },
      });
      child.id = 'rotating-child';
      graph.addNode(parent);
      graph.addNode(child, parent.id);
      if (kind === 'component-set')
        graph.addNode(
          createNode('frame', {
            transform: { x: 200, y: 20, width: 20, height: 20, rotation: 0 },
            componentVariant: { coordinates: {} },
          }),
          parent.id,
        );
      graph.addNode(
        createNode('rect', {
          transform: { x: 0, y: 0, width: 20, height: 10, rotation: 0 },
        }),
        child.id,
      );
      materializeSceneGeometry(graph, [parent.id]);
      const selected = new Set([child.id]);
      const { ctx, presence } = makeCtx(graph, selected);
      const grab = rotationGrab(graph, ctx, selected);
      const interaction = new TransformInteraction(ctx);
      expect(
        interaction.onPointerDown(
          ptr('pointerdown', grab.point.x, grab.point.y),
          grab.point,
          RECT,
        ),
      ).toBe(true);
      const target = cursorAfter(grab.point, grab.centre, 90);
      try {
        for (const degrees of [90, 0, 90]) {
          const sample = cursorAfter(grab.point, grab.centre, degrees);
          interaction.onPointerMove(
            ptr('pointermove', sample.x, sample.y),
            sample,
            RECT,
          );
          const live = effectiveWorldBox(
            graph,
            ctx.worldTransformCache,
            ctx.presence,
            parent.id,
          )!;
          expect(live.width).toBeCloseTo(
            kind === 'hug' ? (degrees ? 40 : 100) : degrees ? 210 : 240,
            7,
          );
          expect(live.height).toBeCloseTo(
            kind === 'hug' ? (degrees ? 100 : 40) : degrees ? 140 : 80,
            7,
          );
          expect(graph.getNode(parent.id)!.components.transform.height).toBe(
            kind === 'hug' ? 40 : 80,
          );
        }
      } finally {
        await interaction.onPointerUp(ptr('pointercancel', target.x, target.y));
        expect(presence.getLocalPresence()).toBeNull();
        graph.destroy();
      }
    },
  );
});

it.each(['roots', 'subtree'] as const)(
  'does not walk layout during a free rotation of 5000 %s',
  async (kind) => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 100, y: 200, width: 300, height: 300, rotation: 0 },
    });
    const selected = new Set<string>();
    graph.batchUpdate(() => {
      if (kind === 'subtree') {
        graph.addNode(frame);
        selected.add(frame.id);
      }
      for (let index = 0; index < 5000; index++) {
        const child = createNode('rect', {
          transform: {
            x: index % 100,
            y: Math.floor(index / 100),
            width: 2,
            height: 3,
            rotation: 0,
          },
        });
        graph.addNode(child, kind === 'subtree' ? frame.id : null);
        if (kind === 'roots') selected.add(child.id);
      }
    });
    const { ctx, presence } = makeCtx(graph, selected);
    const grab = rotationGrab(graph, ctx, selected);
    const interaction = new TransformInteraction(ctx);
    expect(
      interaction.onPointerDown(
        ptr('pointerdown', grab.point.x, grab.point.y),
        grab.point,
        RECT,
      ),
    ).toBe(true);
    const childReads = vi.spyOn(graph, 'getChildIds');
    const target = cursorAfter(grab.point, grab.centre, 15);
    try {
      interaction.onPointerMove(
        ptr('pointermove', target.x, target.y),
        target,
        RECT,
      );
      expect(childReads).not.toHaveBeenCalled();
      const live = presence.getLocalPresence() as {
        overrides: ReadonlyMap<string, unknown>;
      };
      expect(live.overrides.size).toBe(kind === 'roots' ? 5000 : 1);
    } finally {
      childReads.mockRestore();
      await interaction.onPointerUp(ptr('pointercancel', target.x, target.y));
      graph.destroy();
    }
  },
);
