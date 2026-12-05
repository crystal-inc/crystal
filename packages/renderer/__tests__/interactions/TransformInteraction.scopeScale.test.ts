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
 * The live cases read back the advertised handle, presence boxes and actual
 * world corners during the drag. After release the graph is checked in its
 * own parent-local space or against the same independent corner oracle.
 */
import { describe, it, expect, vi } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { filterToTopLevel, LocalScene } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';
import { bindingTargetKey } from '@repo/engine/tokens';
import {
  getNodeWorldCorners,
  WorldTransformCache,
  type HandlePosition,
  type Point,
} from '@repo/engine/geometry';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import { getEffectiveWorldCorners } from '../../src/core/effectiveTransform';
import { TransformInteraction } from '../../src/interactions/gestures/TransformInteraction';
import { buildSelectionHitGeometry } from '../../src/interactions/helpers/selectionHitGeometry';
import { nodeSelection } from '../_sceneSelection';
import { testCanvasStateProvider } from './_testCanvasStateProvider';
import {
  expectPointWithin,
  fixtureChildCorners,
  fixturePoint,
  pointSetCentre,
  ROTATED_GROUP_SCALE_FIXTURE,
  scaleAbout,
} from './_rotatedGroupScaleFixture';

const RECT = { left: 0, top: 0 } as DOMRect;
/** Viewport identity — screen coordinates ARE world coordinates in these tests. */
const VIEWPORT = { x: 0, y: 0, scale: 1 };

type Graph = ReturnType<typeof createStandaloneSceneGraph>;

/** A plain pointer; a group selection is what makes the drag a SCALE. */
function ptr(
  type: string,
  x: number,
  y: number,
  mods: { alt?: boolean } = {},
): PointerEvent {
  return {
    clientX: x,
    clientY: y,
    shiftKey: false,
    altKey: mods.alt ?? false,
    metaKey: false,
    ctrlKey: false,
    type,
  } as unknown as PointerEvent;
}

/** Wrap a top-level node in a same-sized group, which scales on a plain drag. */
function wrapInGroup(graph: Graph, childId: string): string {
  const { x, y, width, height } = graph.getNode(childId)!.components.transform;
  const groupId = `${childId}-group`;
  graph.addNode({
    ...createNode('group', { transform: { x, y, width, height, rotation: 0 } }),
    id: groupId,
  });
  graph.moveNode(childId, groupId);
  graph.updateComponent(childId, 'transform', { x: 0, y: 0 });
  return groupId;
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
      name === 'snap'
        ? { setGuides: vi.fn(), clearGuides: vi.fn() }
        : undefined,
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

const transformOf = (graph: Graph, id: string) =>
  graph.getNode(id)!.components.transform;

const {
  group: ROTATED_GROUP,
  children: ROTATED_CHILDREN,
  factor: ROTATED_FACTOR,
  tolerance: ROTATED_TOLERANCE,
} = ROTATED_GROUP_SCALE_FIXTURE;
const ROTATED_CHILD_IDS = ['small', 'large'] as const;

function rotatedGroupScene(): Graph {
  const graph = createStandaloneSceneGraph();
  graph.addNode({
    ...createNode('group', { transform: { ...ROTATED_GROUP } }),
    id: 'rotated-group',
  });
  ROTATED_CHILDREN.forEach((child, childIndex) => {
    const childId = ROTATED_CHILD_IDS[childIndex]!;
    graph.addNode(
      {
        ...createNode('rect', {
          transform: {
            x: child.x,
            y: child.y,
            width: child.width,
            height: child.height,
            rotation: 0,
          },
        }),
        id: childId,
      },
      'rotated-group',
    );
  });
  return graph;
}

describe('TransformInteraction scale — the whole subtree rides on one factor', () => {
  it('scales authored Auto Layout lengths while preserving modes and linked row gap', async () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('frame', {
        transform: { x: 100, y: 50, width: 200, height: 100, rotation: 0 },
        children: {
          clipContent: false,
          flexLayout: {
            mode: 'flex',
            direction: 'horizontal',
            sizing: { horizontal: 'fixed', vertical: 'hug' },
            alignment: { horizontal: 'start', vertical: 'start' },
            distribution: { mode: 'packed', gap: 30 },
            wrap: true,
            counterAxis: { mode: 'auto' },
            stacking: 'last-on-top',
            padding: { top: 10, right: 12, bottom: 14, left: 16 },
            strokesIncludedInLayout: true,
          },
        },
      }),
      id: 'auto-frame',
    });
    graph.addNode(
      {
        ...createNode('rect', {
          transform: { x: 16, y: 10, width: 60, height: 40, rotation: 0 },
          layoutChild: {
            sizing: { horizontal: 'fill', vertical: 'hug' },
            participation: 'flow',
            bounds: {
              horizontal: { min: 40, max: 80 },
              vertical: { min: 20, max: 60 },
            },
          },
        }),
        id: 'auto-child',
      },
      'auto-frame',
    );
    const selectedIds = new Set([wrapInGroup(graph, 'auto-frame')]);
    const { ctx, commits } = makeCtx(graph, selectedIds);
    const grab = handlePoint(graph, ctx, selectedIds, 'se');
    const interaction = new TransformInteraction(ctx);
    expect(
      interaction.onPointerDown(ptr('pointerdown', grab.x, grab.y), grab, RECT),
    ).toBe(true);
    const target = { x: grab.x - 100, y: grab.y - 50 };
    interaction.onPointerMove(
      ptr('pointermove', target.x, target.y),
      target,
      RECT,
    );
    await interaction.onPointerUp(ptr('pointerup', target.x, target.y));

    expect(commits).toEqual(['Scale']);
    const frame = graph.getNode('auto-frame')!;
    expect(frame.components.transform).toMatchObject({
      width: 100,
      height: 50,
    });
    expect(frame.components.children?.flexLayout).toEqual({
      mode: 'flex',
      direction: 'horizontal',
      sizing: { horizontal: 'fixed', vertical: 'hug' },
      alignment: { horizontal: 'start', vertical: 'start' },
      distribution: { mode: 'packed', gap: 15 },
      wrap: true,
      counterAxis: { mode: 'auto' },
      stacking: 'last-on-top',
      padding: { top: 5, right: 6, bottom: 7, left: 8 },
      strokesIncludedInLayout: true,
    });
    const child = graph.getNode('auto-child')!;
    expect(child.components.transform).toMatchObject({
      x: 8,
      y: 5,
      width: 30,
      height: 20,
    });
    expect(child.components.layoutChild).toEqual({
      sizing: { horizontal: 'fill', vertical: 'hug' },
      participation: 'flow',
      bounds: {
        horizontal: { min: 20, max: 40 },
        vertical: { min: 10, max: 30 },
      },
    });
  });

  it('takes ownership of every scaled Auto Layout length by clearing its token binding', async () => {
    const source = { source: '{spacing.scale}' };
    const unrelatedKey = bindingTargetKey({
      kind: 'appearance',
      field: 'opacity',
    });
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 200, height: 100, rotation: 0 },
        children: {
          clipContent: false,
          flexLayout: {
            mode: 'flex',
            direction: 'horizontal',
            sizing: { horizontal: 'fixed', vertical: 'fixed' },
            alignment: { horizontal: 'start', vertical: 'start' },
            distribution: { mode: 'packed', gap: 30 },
            wrap: true,
            counterAxis: { mode: 'auto', gap: 20 },
            stacking: 'last-on-top',
            padding: { top: 10, right: 12, bottom: 14, left: 16 },
            strokesIncludedInLayout: false,
          },
        },
        valueSources: {
          sources: Object.fromEntries(
            (
              [
                { kind: 'transform', field: 'width' },
                { kind: 'transform', field: 'height' },
                { kind: 'layout', field: 'gap' },
                { kind: 'layout', field: 'counterAxisSpacing' },
                { kind: 'layout', field: 'paddingTop' },
                { kind: 'layout', field: 'paddingRight' },
                { kind: 'layout', field: 'paddingBottom' },
                { kind: 'layout', field: 'paddingLeft' },
              ] as const
            ).map((target) => [bindingTargetKey(target), source]),
          ),
        },
      }),
      id: 'bound-frame',
    });
    graph.updateComponent('bound-frame', 'valueSources', {
      sources: {
        ...graph.getNode('bound-frame')!.components.valueSources!.sources,
        [unrelatedKey]: source,
      },
    });
    graph.addNode(
      {
        ...createNode('rect', {
          transform: { x: 16, y: 10, width: 60, height: 40, rotation: 0 },
          layoutChild: {
            sizing: { horizontal: 'fixed', vertical: 'fixed' },
            participation: 'flow',
            bounds: {
              horizontal: { min: 40, max: 80 },
              vertical: { min: 20, max: 60 },
            },
          },
          valueSources: {
            sources: Object.fromEntries(
              (
                [
                  { kind: 'transform', field: 'minWidth' },
                  { kind: 'transform', field: 'maxWidth' },
                  { kind: 'transform', field: 'minHeight' },
                  { kind: 'transform', field: 'maxHeight' },
                ] as const
              ).map((target) => [bindingTargetKey(target), source]),
            ),
          },
        }),
        id: 'bound-child',
      },
      'bound-frame',
    );
    graph.updateComponent('bound-child', 'valueSources', {
      sources: {
        ...graph.getNode('bound-child')!.components.valueSources!.sources,
        [unrelatedKey]: source,
      },
    });

    const selectedIds = new Set([wrapInGroup(graph, 'bound-frame')]);
    const { ctx } = makeCtx(graph, selectedIds);
    const grab = handlePoint(graph, ctx, selectedIds, 'se');
    const target = { x: grab.x - 100, y: grab.y - 50 };
    const interaction = new TransformInteraction(ctx);
    expect(
      interaction.onPointerDown(ptr('pointerdown', grab.x, grab.y), grab, RECT),
    ).toBe(true);
    interaction.onPointerMove(
      ptr('pointermove', target.x, target.y),
      target,
      RECT,
    );
    await interaction.onPointerUp(ptr('pointerup', target.x, target.y));

    expect(
      graph.getNode('bound-frame')!.components.valueSources?.sources,
    ).toEqual({
      [unrelatedKey]: source,
    });
    expect(
      graph.getNode('bound-child')!.components.valueSources?.sources,
    ).toEqual({
      [unrelatedKey]: source,
    });
  });

  it('previews and commits a turned lopsided group about the published opposite corner', async () => {
    const graph = rotatedGroupScene();
    const selectedIds = new Set(['rotated-group']);
    const { ctx, commits } = makeCtx(graph, selectedIds);
    const fixed = handlePoint(graph, ctx, selectedIds, 'nw');
    const grab = handlePoint(graph, ctx, selectedIds, 'se');
    expectPointWithin(
      fixed,
      fixturePoint({ x: 0, y: 0 }),
      ROTATED_TOLERANCE.exactPoint,
    );
    expectPointWithin(
      grab,
      fixturePoint({ x: ROTATED_GROUP.width, y: ROTATED_GROUP.height }),
      ROTATED_TOLERANCE.exactPoint,
    );

    const originalCorners = fixtureChildCorners();
    const publishedCentre = {
      x: ROTATED_GROUP.x + ROTATED_GROUP.width / 2,
      y: ROTATED_GROUP.y + ROTATED_GROUP.height / 2,
    };
    const childAabbCentre = pointSetCentre(originalCorners.flat());
    expect(
      Math.hypot(
        publishedCentre.x - childAabbCentre.x,
        publishedCentre.y - childAabbCentre.y,
      ),
    ).toBeGreaterThan(ROTATED_TOLERANCE.minimumAabbCentreSeparation);

    const localDrag = {
      x: ROTATED_GROUP.width * (ROTATED_FACTOR - 1),
      y: ROTATED_GROUP.height * (ROTATED_FACTOR - 1),
    };
    const radians = (ROTATED_GROUP.rotation * Math.PI) / 180;
    const delta = {
      x: localDrag.x * Math.cos(radians) - localDrag.y * Math.sin(radians),
      y: localDrag.x * Math.sin(radians) + localDrag.y * Math.cos(radians),
    };
    const target = { x: grab.x + delta.x, y: grab.y + delta.y };
    const interaction = new TransformInteraction(ctx);
    expect(
      interaction.onPointerDown(ptr('pointerdown', grab.x, grab.y), grab, RECT),
    ).toBe(true);
    interaction.onPointerMove(
      ptr('pointermove', target.x, target.y),
      target,
      RECT,
    );
    const presence = ctx.presence.getLocalPresence();
    expect(presence?.kind).toBe('scale');
    expectPointWithin(
      handlePoint(graph, ctx, selectedIds, 'nw'),
      fixed,
      ROTATED_TOLERANCE.livePoint,
    );
    const liveGroup = presence!.overrides.get('rotated-group')!.transform!;
    const expectedCentre = scaleAbout(publishedCentre, fixed);
    expectPointWithin(
      {
        x: liveGroup.x + liveGroup.width / 2,
        y: liveGroup.y + liveGroup.height / 2,
      },
      expectedCentre,
      ROTATED_TOLERANCE.livePoint,
    );
    const expectedCorners = originalCorners.map((corners) =>
      corners.map((corner) => scaleAbout(corner, fixed)),
    );
    ROTATED_CHILD_IDS.forEach((id, childIndex) => {
      const corners = getEffectiveWorldCorners(
        graph,
        new WorldTransformCache(),
        ctx.presence,
        id,
      );
      if (!corners) throw new Error(`${id} has no live world corners`);
      corners.forEach((corner, cornerIndex) =>
        expectPointWithin(
          corner,
          expectedCorners[childIndex]![cornerIndex]!,
          ROTATED_TOLERANCE.livePoint,
        ),
      );
    });

    await interaction.onPointerUp(ptr('pointerup', target.x, target.y));
    expect(commits).toEqual(['Scale']);

    const after = buildSelectionHitGeometry({
      selectedIds,
      graph,
      presence: ctx.presence,
      worldTransformCache: new WorldTransformCache(),
      viewport: VIEWPORT,
      editingNodeId: null,
      hoveredId: null,
    });
    const fixedAfter = after.handles.find((handle) => handle.position === 'nw');
    if (!fixedAfter)
      throw new Error('selection advertises no nw handle after scale');
    expectPointWithin({ x: fixedAfter.screenX, y: fixedAfter.screenY }, fixed);

    const groupResult = transformOf(graph, 'rotated-group');
    expectPointWithin(
      {
        x: groupResult.x + groupResult.width / 2,
        y: groupResult.y + groupResult.height / 2,
      },
      expectedCentre,
    );

    ROTATED_CHILD_IDS.forEach((childId, childIndex) => {
      const actual = getNodeWorldCorners(graph, childId);
      if (!actual) throw new Error(`${childId} has no committed world corners`);
      actual.forEach((corner, cornerIndex) => {
        expectPointWithin(corner, expectedCorners[childIndex]![cornerIndex]!);
      });
    });
  });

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
    expect(
      interaction.onPointerDown(
        ptr('pointerdown', grab.x, grab.y, { alt: true }),
        grab,
        RECT,
      ),
    ).toBe(true);
    const target = { x: grab.x + 50, y: grab.y };
    interaction.onPointerMove(
      ptr('pointermove', target.x, target.y, { alt: true }),
      target,
      RECT,
    );
    await interaction.onPointerUp(
      ptr('pointerup', target.x, target.y, { alt: true }),
    );

    expect(commits).toEqual(['Scale']);

    // The group: centred on (150, 90) throughout, both sides doubled.
    expect(transformOf(graph, 'g')).toMatchObject({
      x: 50,
      y: 10,
      width: 200,
      height: 160,
    });
    // The frame: its own local offset doubled inside the group's NEW box. Were
    // the group's start frame used on both sides of the composition, its origin
    // would be counted twice and this would land at (-30, -20).
    expect(transformOf(graph, 'f')).toMatchObject({
      x: 20,
      y: 40,
      width: 80,
      height: 60,
    });
    // The rect, two levels down — the doubling would compound here.
    expect(transformOf(graph, 'r')).toMatchObject({
      x: 10,
      y: 10,
      width: 40,
      height: 20,
    });
  });

  it('normalizes ancestor and child selection, then carries every descendant once', async () => {
    const graph = nestedScene();
    // The product normalizes selection at writes through this engine helper.
    // A selected ancestor owns the gesture even if the child was selected first.
    const selectedIds = new Set(filterToTopLevel(graph, ['f', 'g']));
    expect([...selectedIds]).toEqual(['g']);
    const { ctx, commits } = makeCtx(graph, selectedIds);
    const grab = handlePoint(graph, ctx, selectedIds, 'e');
    expect(grab).toEqual({ x: 200, y: 90 });
    const updateComponent = vi.spyOn(graph, 'updateComponent');

    const interaction = new TransformInteraction(ctx);
    expect(
      interaction.onPointerDown(ptr('pointerdown', grab.x, grab.y), grab, RECT),
    ).toBe(true);
    const target = { x: grab.x + 40, y: grab.y };
    interaction.onPointerMove(
      ptr('pointermove', target.x, target.y),
      target,
      RECT,
    );
    await interaction.onPointerUp(ptr('pointerup', target.x, target.y));

    expect(commits).toEqual(['Scale']);
    const transformWriteIds = updateComponent.mock.calls
      .filter(([, component]) => component === 'transform')
      .map(([id]) => id)
      .sort();
    expect(transformWriteIds).toEqual(['f', 'g', 'r']);

    // Shared width 100 grows by 40: all levels take the same 1.4 factor.
    // Explicitly selecting the child must not scale its subtree a second time.
    expect(getNodeWorldCorners(graph, 'g')).toEqual([
      { x: 100, y: 34 },
      { x: 240, y: 34 },
      { x: 240, y: 146 },
      { x: 100, y: 146 },
    ]);
    expect(getNodeWorldCorners(graph, 'f')).toEqual([
      { x: 114, y: 62 },
      { x: 170, y: 62 },
      { x: 170, y: 104 },
      { x: 114, y: 104 },
    ]);
    expect(getNodeWorldCorners(graph, 'r')).toEqual([
      { x: 121, y: 69 },
      { x: 149, y: 69 },
      { x: 149, y: 83 },
      { x: 121, y: 83 },
    ]);
  });

  it('couples both axes without Shift — that is what makes it a scale', async () => {
    const graph = nestedScene();
    const selectedIds = new Set(['g']);
    const { ctx } = makeCtx(graph, selectedIds);

    const grab = handlePoint(graph, ctx, selectedIds, 'e');
    const interaction = new TransformInteraction(ctx);
    interaction.onPointerDown(ptr('pointerdown', grab.x, grab.y), grab, RECT);
    const target = { x: grab.x + 100, y: grab.y };
    interaction.onPointerMove(
      ptr('pointermove', target.x, target.y),
      target,
      RECT,
    );
    await interaction.onPointerUp(ptr('pointerup', target.x, target.y));

    // The dragged axis holds its far edge (x stays at 100 and the width
    // doubles); the axis the handle does not touch has no edge to hold and grows
    // about its own middle, so the height doubles too and the box rises by 40.
    // A resize would have left the height at 80 — the coupling is the whole
    // difference.
    const box = transformOf(graph, 'g');
    expect(box).toMatchObject({ x: 100, y: 10, width: 200, height: 160 });
  });

  it('uses the closest proportional size for a diagonal drag', async () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('rect', {
        transform: { x: 1500, y: 2250, width: 300, height: 80, rotation: 0 },
      }),
      id: 'subject',
    });
    const groupId = wrapInGroup(graph, 'subject');
    const child = { x: 70, y: 12, width: 80, height: 22 };
    graph.addNode(
      {
        ...createNode('rect', { transform: { ...child, rotation: 0 } }),
        id: 'offset-child',
      },
      groupId,
    );
    const selectedIds = new Set([groupId]);
    const { ctx, commits } = makeCtx(graph, selectedIds);

    const grab = handlePoint(graph, ctx, selectedIds, 'se');
    expect(grab).toEqual({ x: 1800, y: 2330 });
    const interaction = new TransformInteraction(ctx);
    expect(
      interaction.onPointerDown(ptr('pointerdown', grab.x, grab.y), grab, RECT),
    ).toBe(true);
    const target = { x: grab.x + 60, y: grab.y + 40 };
    interaction.onPointerMove(
      ptr('pointermove', target.x, target.y),
      target,
      RECT,
    );
    const presence = ctx.presence.getLocalPresence();
    expect(presence?.kind).toBe('scale');
    const groupBox = presence!.overrides.get(groupId)!.transform!;
    const childBox = presence!.overrides.get('offset-child')!.transform!;
    const factor = 294 / 241;
    // Group transport can round pixels before the commit. Compare both axes
    // to the scalar result within the same half-pixel bound as its write policy.
    expect(groupBox.width).toBeCloseTo(300 * factor, 0);
    expect(groupBox.height).toBeCloseTo(80 * factor, 0);
    expect(childBox.width / child.width).toBeCloseTo(factor, 1);
    expect(childBox.height / child.height).toBeCloseTo(factor, 1);
    expect((childBox.x - groupBox.x) / child.x).toBeCloseTo(factor, 1);
    expect((childBox.y - groupBox.y) / child.y).toBeCloseTo(factor, 1);

    await interaction.onPointerUp(ptr('pointerup', target.x, target.y));

    expect(commits).toEqual(['Scale']);
    const result = transformOf(graph, groupId);
    // Projecting (360, 120) onto the 300:80 diagonal gives factor 294/241.
    // The group's transform write policy rounds the resulting box to pixels.
    expect(result).toMatchObject({ x: 1500, y: 2250, width: 366, height: 98 });
    expect(result.x + result.width / 2).toBeCloseTo(1683, 9);
    expect(result.y + result.height / 2).toBeCloseTo(2299, 9);
  });

  it('leaves the subtree alone on a plain resize', async () => {
    // A frame constrains its children, so an ordinary side-handle drag stays
    // a resize and does not carry the subtree.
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
      {
        ...ptr('pointermove', target.x, target.y),
        metaKey: false,
      } as PointerEvent,
      target,
      RECT,
    );
    const presence = ctx.presence.getLocalPresence();
    expect(presence?.kind).toBe('resize');
    expect(presence?.overrides.get('outer')?.transform).toMatchObject({
      width: 200,
      height: 80,
    });
    expect(presence?.overrides.get('inner')).toBeUndefined();
    await interaction.onPointerUp({
      ...ptr('pointerup', target.x, target.y),
      metaKey: false,
    } as PointerEvent);

    expect(commits).toEqual(['Resize']);
    expect(transformOf(graph, 'outer')).toMatchObject({
      width: 200,
      height: 80,
    });
    expect(transformOf(graph, 'inner')).toMatchObject({
      x: 10,
      y: 20,
      width: 40,
      height: 30,
    });
  });

  it('projects a horizontal screen drag into the turned box before scaling descendants', async () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('frame', {
        transform: { x: 500, y: 300, width: 2000, height: 2000, rotation: 0 },
      }),
      id: 'turned',
    });
    graph.updateComponent('turned', 'transform', { rotation: 37 });
    graph.addNode(
      {
        ...createNode('group', {
          transform: { x: 100, y: 80, width: 380, height: 300, rotation: 0 },
        }),
        id: 'g',
      },
      'turned',
    );
    const children = [
      { id: 'small', x: 0, y: 0, width: 90, height: 50 },
      { id: 'large', x: 310, y: 170, width: 70, height: 130 },
    ] as const;
    for (const child of children) {
      graph.addNode(
        {
          ...createNode('rect', {
            transform: { ...child, rotation: 0 },
          }),
          id: child.id,
        },
        'g',
      );
    }
    const selectedIds = new Set(['g']);
    const { ctx, commits } = makeCtx(graph, selectedIds);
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

    // Independent oracle: scalar trig only. The parent turns about its centre;
    // neither selection placement nor any engine affine helper participates.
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
    const fixed = parentPoint({ x: 100, y: 230 });
    const grab = parentPoint({ x: 480, y: 230 });
    expectPointWithin(
      { x: heldBefore.screenX, y: heldBefore.screenY },
      fixed,
      1e-9,
    );
    expectPointWithin({ x: east.screenX, y: east.screenY }, grab, 1e-9);

    const originalCorners = children.map((child) => [
      parentPoint({ x: 100 + child.x, y: 80 + child.y }),
      parentPoint({ x: 100 + child.x + child.width, y: 80 + child.y }),
      parentPoint({
        x: 100 + child.x + child.width,
        y: 80 + child.y + child.height,
      }),
      parentPoint({ x: 100 + child.x, y: 80 + child.y + child.height }),
    ]);
    const screenDrag = { x: 80, y: 0 };
    const boxLocalFactor = 1 + (screenDrag.x * cos + screenDrag.y * sin) / 380;
    const worldAxisFactor = 1 + screenDrag.x / 380;
    const scaleAboutFixed = (point: Point, factor: number): Point => ({
      x: fixed.x + factor * (point.x - fixed.x),
      y: fixed.y + factor * (point.y - fixed.y),
    });
    const expectedCorners = originalCorners.map((corners) =>
      corners.map((corner) => scaleAboutFixed(corner, boxLocalFactor)),
    );
    const worldAxisCorners = originalCorners.map((corners) =>
      corners.map((corner) => scaleAboutFixed(corner, worldAxisFactor)),
    );
    const candidateSeparation = Math.max(
      ...expectedCorners.flatMap((corners, childIndex) =>
        corners.map((corner, cornerIndex) => {
          const world = worldAxisCorners[childIndex]![cornerIndex]!;
          return Math.hypot(corner.x - world.x, corner.y - world.y);
        }),
      ),
    );
    expect(candidateSeparation).toBeGreaterThan(5);

    const interaction = new TransformInteraction(ctx);
    expect(
      interaction.onPointerDown(ptr('pointerdown', grab.x, grab.y), grab, RECT),
    ).toBe(true);
    const target = { x: grab.x + screenDrag.x, y: grab.y + screenDrag.y };
    interaction.onPointerMove(
      ptr('pointermove', target.x, target.y),
      target,
      RECT,
    );
    await interaction.onPointerUp(ptr('pointerup', target.x, target.y));
    expect(commits).toEqual(['Scale']);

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
    expectPointWithin({ x: heldAfter.screenX, y: heldAfter.screenY }, fixed);
    children.forEach((child, childIndex) => {
      const actual = getNodeWorldCorners(graph, child.id);
      if (!actual)
        throw new Error(`${child.id} has no committed world corners`);
      actual.forEach((corner, cornerIndex) => {
        expectPointWithin(corner, expectedCorners[childIndex]![cornerIndex]!);
      });
    });
  });
});
