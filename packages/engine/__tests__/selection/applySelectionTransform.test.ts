/**
 * `applySelectionTransform` — the join between "a gesture has decided" and "the
 * nodes have moved".
 *
 * Everything here is a fixture the join can get WRONG in a way the numbers show.
 * The two scopes are deliberately asymmetric and take deliberately different
 * matrices, so applying one placement's matrix to the other scope — or dropping
 * a placement, or stopping after the first — lands somewhere else rather than
 * somewhere equal. The third scope carries a descendant, which a join that
 * walked `scope.members` itself instead of delegating would silently leave
 * behind.
 */
import { describe, expect, it } from 'vitest';
import { applySelectionTransform } from '../../src/selection/applySelectionTransform';
import { applyScopeTransform } from '../../src/selection/applyScopeTransform';
import { carrySubtrees } from '../../src/selection/carrySubtrees';
import { resolveScopes } from '../../src/selection/resolveScopes';
import { createNode } from '../../src/nodes/factory';
import { createStandaloneSceneGraph } from '../../src/testing';
import {
  getNodeWorldCorners,
  IDENTITY_AFFINE,
  type Affine2D,
} from '../../src/geometry';
import type { Scope, ScopePlacement } from '../../src/selection/types';
import type { TransformComponent } from '../../src/nodes/types';

interface MemberSpec extends TransformComponent {
  readonly id: string;
}

interface CarriedSpec extends MemberSpec {
  readonly containerId: string;
}

/**
 * `bounds`, `orientation`, `parentId` and `parentWorld` are placeholders: they
 * describe the scope to whatever BUILT the matrix, and the join never reads
 * them.
 */
function scopeWith(
  parentId: string,
  members: readonly MemberSpec[],
  carried: readonly CarriedSpec[] = [],
): Scope {
  return {
    parentId,
    members: members.map((m) => ({ id: m.id, transform: { ...m } })),
    carried: carried.map((m) => ({
      id: m.id,
      containerId: m.containerId,
      transform: { ...m },
    })),
    parentWorld: IDENTITY_AFFINE,
    bounds: { x: 0, y: 0, width: 0, height: 0 },
    orientation: 0,
  };
}

/** A translation of `(5, 7)`. */
const SHIFTED: Affine2D = { a: 1, b: 0, c: 0, d: 1, tx: 5, ty: 7 };

/** A doubling about the world origin. */
const DOUBLED_ABOUT_ORIGIN: Affine2D = { a: 2, b: 0, c: 0, d: 2, tx: 0, ty: 0 };

/**
 * A doubling about `(150, 90)` — the centre of `CONTAINER` below, i.e. the point
 * an Alt-anchored scale holds still. A fixed point AWAY from the container's own
 * origin is what distinguishes a correctly framed carried member from one placed
 * against a frozen start frame, so the carried case is measured there rather
 * than at a corner anchor, where every candidate implementation agrees.
 */
const DOUBLED_ABOUT_CONTAINER_CENTRE: Affine2D = {
  a: 2,
  b: 0,
  c: 0,
  d: 2,
  tx: -150,
  ty: -90,
};

const SCOPE_A = scopeWith('fa', [
  { id: 'a1', x: 10, y: 20, width: 40, height: 25, rotation: 0 },
]);

const SCOPE_B = scopeWith('fb', [
  { id: 'b1', x: 200, y: 100, width: 30, height: 30, rotation: 13 },
]);

const CONTAINER: MemberSpec = {
  id: 'c',
  x: 100,
  y: 50,
  width: 100,
  height: 80,
  rotation: 0,
};

const SCOPE_C = scopeWith(
  'fc',
  [CONTAINER],
  [
    {
      id: 'cc',
      x: 12,
      y: 9,
      width: 20,
      height: 10,
      rotation: 0,
      containerId: 'c',
    },
  ],
);

const PLACEMENTS: readonly ScopePlacement[] = [
  { scope: SCOPE_A, matrix: SHIFTED },
  { scope: SCOPE_B, matrix: DOUBLED_ABOUT_ORIGIN },
  { scope: SCOPE_C, matrix: DOUBLED_ABOUT_CONTAINER_CENTRE },
];

function boxOf(patches: Map<string, Partial<TransformComponent>>, id: string) {
  const patch = patches.get(id);
  expect(patch, `no patch for '${id}'`).toBeDefined();
  return patch!;
}

function nestedSelectionGraph() {
  const graph = createStandaloneSceneGraph();
  graph.addNode({
    ...createNode('frame', {
      transform: { x: 100, y: 50, width: 100, height: 80, rotation: 0 },
    }),
    id: 'ancestor',
  });
  graph.addNode(
    {
      ...createNode('frame', {
        transform: { x: 10, y: 20, width: 40, height: 30, rotation: 0 },
      }),
      id: 'child',
    },
    'ancestor',
  );
  graph.addNode(
    {
      ...createNode('rect', {
        transform: { x: 5, y: 7, width: 20, height: 10, rotation: 0 },
      }),
      id: 'grandchild',
    },
    'child',
  );
  return graph;
}

describe('applySelectionTransform', () => {
  it('writes every node of every placement, and nothing else', () => {
    const patches = applySelectionTransform(PLACEMENTS);
    expect([...patches.keys()].sort()).toEqual(['a1', 'b1', 'c', 'cc']);
  });

  it('gives each scope ITS OWN matrix', () => {
    const patches = applySelectionTransform(PLACEMENTS);

    // `a1` is translated by (5, 7) and keeps its size. Under the OTHER scope's
    // matrix it would double to 80x50 and land at (20, 40).
    const a1 = boxOf(patches, 'a1');
    expect(a1.x).toBeCloseTo(15, 9);
    expect(a1.y).toBeCloseTo(27, 9);
    expect(a1.width).toBeCloseTo(40, 9);
    expect(a1.height).toBeCloseTo(25, 9);

    // `b1` doubles about the origin: its centre (215, 115) goes to (430, 230)
    // and its sides double, so the box origin is (400, 200). Under the OTHER
    // scope's matrix it would merely shift to (205, 107) at its original size.
    // It is turned so that a position derived from a corner rather than from the
    // centre cannot agree by accident.
    const b1 = boxOf(patches, 'b1');
    expect(b1.x).toBeCloseTo(400, 9);
    expect(b1.y).toBeCloseTo(200, 9);
    expect(b1.width).toBeCloseTo(60, 9);
    expect(b1.height).toBeCloseTo(60, 9);
    expect(b1.rotation).toBeCloseTo(13, 9);
  });

  it('carries a descendant along with the member that contains it', () => {
    const patches = applySelectionTransform(PLACEMENTS);

    // The container doubles about its own centre, so it keeps that centre and
    // grows to 200x160 — origin (50, 10).
    const container = boxOf(patches, 'c');
    expect(container.x).toBeCloseTo(50, 9);
    expect(container.y).toBeCloseTo(10, 9);
    expect(container.width).toBeCloseTo(200, 9);
    expect(container.height).toBeCloseTo(160, 9);

    // Its child rides the same factor INSIDE it: local (12, 9) at 20x10 becomes
    // local (24, 18) at 40x20. Every number here is the child's own local
    // doubled, which is the whole meaning of "the subtree came too".
    const child = boxOf(patches, 'cc');
    expect(child.x).toBeCloseTo(24, 9);
    expect(child.y).toBeCloseTo(18, 9);
    expect(child.width).toBeCloseTo(40, 9);
    expect(child.height).toBeCloseTo(20, 9);
  });

  it('emits one patch per nested owner and preserves its exact visible corners', () => {
    const graph = nestedSelectionGraph();
    const scopes = carrySubtrees(
      // Child first makes an overlapping implementation observably depend on
      // merge order: an ancestor patch would overwrite it if it arrived last.
      resolveScopes(['child', 'ancestor'], graph),
      graph,
    );
    const placements = scopes.map((scope) => ({
      scope,
      matrix:
        scope.parentId === null
          ? { a: 2, b: 0, c: 0, d: 2, tx: -150, ty: -90 }
          : { a: 3, b: 0, c: 0, d: 3, tx: -60, ty: -70 },
    }));

    const emittedIds = placements.flatMap(({ scope, matrix }) => [
      ...applyScopeTransform(scope, matrix).keys(),
    ]);
    expect(emittedIds).toEqual(['child', 'grandchild', 'ancestor']);
    expect(
      Object.fromEntries(
        ['ancestor', 'child', 'grandchild'].map((id) => [
          id,
          emittedIds.filter((candidate) => candidate === id).length,
        ]),
      ),
    ).toEqual({ ancestor: 1, child: 1, grandchild: 1 });

    const patches = applySelectionTransform(placements);
    expect([...patches.keys()].sort()).toEqual([
      'ancestor',
      'child',
      'grandchild',
    ]);
    for (const [id, patch] of patches) {
      graph.updateComponent(id, 'transform', patch);
    }

    expect(getNodeWorldCorners(graph, 'ancestor')).toEqual([
      { x: 50, y: 10 },
      { x: 250, y: 10 },
      { x: 250, y: 170 },
      { x: 50, y: 170 },
    ]);
    expect(getNodeWorldCorners(graph, 'child')).toEqual([
      { x: 20, y: 0 },
      { x: 140, y: 0 },
      { x: 140, y: 90 },
      { x: 20, y: 90 },
    ]);
    expect(getNodeWorldCorners(graph, 'grandchild')).toEqual([
      { x: 35, y: 21 },
      { x: 95, y: 21 },
      { x: 95, y: 51 },
      { x: 35, y: 51 },
    ]);
  });

  it('writes nothing for an empty selection', () => {
    expect(applySelectionTransform([]).size).toBe(0);
  });
});
