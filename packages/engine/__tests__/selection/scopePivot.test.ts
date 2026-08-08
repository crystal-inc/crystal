import { describe, expect, it } from 'vitest';
import { scopePivot } from '../../src/selection/scopePivot';
import { resolveScopes } from '../../src/selection/resolveScopes';
import { IDENTITY_AFFINE, type Bounds } from '../../src/geometry';
import { createNode } from '../../src/nodes/factory';
import { createStandaloneSceneGraph } from '../../src/testing';
import {
  ORIENTED_PAIR,
  ORIENTED_PAIR_AABB,
  ORIENTED_PAIR_AABB_CENTRE,
  ORIENTED_PAIR_FRAME_CENTRE,
  ORIENTED_PAIR_ORIENTATION,
  type MemberSpec,
} from './_orientedPair';
import { ROTATE_TWO_IN_ONE_PARENT, ROTATE_TWO_SCOPES } from './__goldens__/scopeTransforms';
import type { Scope } from '../../src/selection/types';
import type { BaseNode } from '../../src/nodes/types';

/**
 * A scope whose `bounds` are HANDED IN rather than derived.
 *
 * The pivot is a read of the union `resolveScopes` published, so every
 * expectation below is met by supplying that union from a frozen or hand-derived
 * value — never by recomputing it the way the production code would. `members`
 * and `orientation` come along because a `Scope` has them; nothing here should
 * make the answer depend on either, and the last test in this file enforces it.
 */
function scopeWith(
  members: readonly MemberSpec[],
  bounds: Bounds,
  orientation = 0,
): Scope {
  return {
    parentId: 'f1',
    members: members.map((m) => ({ id: m.id, transform: { ...m } })),
    carried: [],
    parentWorld: IDENTITY_AFFINE,
    bounds,
    orientation,
  };
}

/** A degenerate box AT a point — its centre is that point, exactly. */
function boxAt(point: { x: number; y: number }): Bounds {
  return { x: point.x, y: point.y, width: 0, height: 0 };
}

/**
 * The same members resolved through the real pipeline, so the scope carries the
 * `bounds` PRODUCTION would give it. Used where the claim is about the pivot
 * agreeing with the published union rather than about a frozen number.
 */
function resolvedScope(members: readonly MemberSpec[]): Scope {
  const graph = createStandaloneSceneGraph();
  const node = (id: string, base: BaseNode): BaseNode => ({ ...base, id });
  graph.addNode(
    node(
      'f1',
      createNode('frame', { transform: { x: 0, y: 0, width: 1000, height: 1000, rotation: 0 } }),
    ),
  );
  for (const m of members) {
    graph.addNode(
      node(
        m.id,
        createNode('rect', {
          transform: {
            x: m.x,
            y: m.y,
            width: m.width,
            height: m.height,
            rotation: m.rotation,
          },
        }),
      ),
      'f1',
    );
  }
  return resolveScopes(
    members.map((m) => m.id),
    graph,
  )[0]!;
}

describe('scopePivot on the audit goldens', () => {
  // Each golden's `pivot` IS the centre of its members' axis-aligned union —
  // they are rotation-0 scopes, so there is only one candidate. Resolving them
  // through the real pipeline is what makes these more than a tautology: the
  // union `resolveScopes` publishes has to land on the frozen number.
  it('centres probe R1 on the pair box', () => {
    const g = ROTATE_TWO_IN_ONE_PARENT;
    expect(scopePivot(resolvedScope(g.members))).toEqual(g.pivot);
  });

  it('centres probe R5 scope A on its pair box', () => {
    const g = ROTATE_TWO_SCOPES.scopeA;
    expect(scopePivot(resolvedScope(g.members))).toEqual(g.pivot);
  });

  it('puts a lone member on its own centre', () => {
    const g = ROTATE_TWO_SCOPES.scopeB;
    expect(scopePivot(resolvedScope(g.members))).toEqual(g.pivot);
  });
});

/**
 * THE CASE THE MEASUREMENT DECIDED. At a shared 30° the two candidate boxes come
 * apart, and the reference tool draws — and turns about — the AXIS-ALIGNED one.
 * See `scopePivot`'s own note and the goldens header for the numbers that settled
 * it.
 */
describe('scopePivot on a scope whose members share a rotation', () => {
  const oriented = scopeWith(ORIENTED_PAIR, ORIENTED_PAIR_AABB, ORIENTED_PAIR_ORIENTATION);

  it('is the centre of the axis-aligned union, the box the chrome draws', () => {
    const pivot = scopePivot(oriented);
    expect(pivot.x).toBeCloseTo(ORIENTED_PAIR_AABB_CENTRE.x, 6);
    expect(pivot.y).toBeCloseTo(ORIENTED_PAIR_AABB_CENTRE.y, 6);
  });

  it('is NOT the centre of the box measured in the members own frame', () => {
    // The candidate the first implementation used, ~43 units away on this
    // fixture. Nothing anchors there any more — `resizeScope` holds this same
    // AABB centre still when its anchor is the centre, which `resizeScope.test`
    // asserts from the other side — so this case exists purely to keep the
    // rejected answer named and provably missed.
    const pivot = scopePivot(oriented);
    const gap = Math.hypot(
      pivot.x - ORIENTED_PAIR_FRAME_CENTRE.x,
      pivot.y - ORIENTED_PAIR_FRAME_CENTRE.y,
    );
    expect(gap).toBeGreaterThan(1);
  });

  it('follows a lone rotated member to its own centre', () => {
    // A single box's axis-aligned union is centred on the box, at every angle —
    // so a lone member spins in place whatever it is turned to.
    const lone: MemberSpec[] = [{ id: 'a', x: 150, y: 150, width: 100, height: 100, rotation: 37 }];
    const pivot = scopePivot(resolvedScope(lone));
    expect(pivot.x).toBeCloseTo(200, 9);
    expect(pivot.y).toBeCloseTo(200, 9);
  });
});

/**
 * The pivot must be the centre of the union `resolveScopes` PUBLISHED, on every
 * shape of selection — bit for bit, not to a tolerance. A second derivation
 * would agree on most of these and come apart on the turned and lopsided ones,
 * which is precisely the corpus below.
 */
const CORPUS: ReadonlyArray<{
  readonly name: string;
  readonly members: readonly MemberSpec[];
}> = [
  {
    name: 'two squares side by side',
    members: [
      { id: 'a', x: 100, y: 100, width: 100, height: 100, rotation: 0 },
      { id: 'b', x: 400, y: 100, width: 100, height: 100, rotation: 0 },
    ],
  },
  {
    name: 'a single member',
    members: [{ id: 'a', x: 150, y: 150, width: 100, height: 100, rotation: 0 }],
  },
  {
    name: 'members straddling the parent origin',
    members: [
      { id: 'a', x: -220, y: -140, width: 60, height: 40, rotation: 0 },
      { id: 'b', x: 30, y: 90, width: 100, height: 10, rotation: 0 },
    ],
  },
  {
    name: 'fractional positions and sizes',
    members: [
      { id: 'a', x: 12.375, y: -3.5, width: 47.25, height: 9.125, rotation: 0 },
      { id: 'b', x: 101.5, y: 66.875, width: 3.75, height: 210.25, rotation: 0 },
    ],
  },
  {
    name: 'three members of very different sizes',
    members: [
      { id: 'a', x: 0, y: 0, width: 1000, height: 4, rotation: 0 },
      { id: 'b', x: 500, y: 20, width: 3, height: 700, rotation: 0 },
      { id: 'c', x: -40, y: 300, width: 90, height: 90, rotation: 0 },
    ],
  },
  {
    name: 'members that SHARE a lopsided rotation',
    members: ORIENTED_PAIR,
  },
  {
    name: 'members whose rotations DISAGREE, so the scope reports orientation 0',
    members: [
      { id: 'a', x: 100, y: 100, width: 100, height: 100, rotation: 22 },
      { id: 'b', x: 400, y: 100, width: 100, height: 100, rotation: 61 },
    ],
  },
];

describe('scopePivot is the centre of the scope bounds', () => {
  it.each(CORPUS)('$name — bit for bit', ({ members }) => {
    const scope = resolvedScope(members);
    const pivot = scopePivot(scope);
    expect(pivot.x).toBe(scope.bounds.x + scope.bounds.width / 2);
    expect(pivot.y).toBe(scope.bounds.y + scope.bounds.height / 2);
  });
});

describe('scopePivot reads nothing but the published bounds', () => {
  it('never touches the members, the orientation, the parent or its affine', () => {
    // `bounds` is what `resolveScopes` measured. Measuring it a SECOND time from
    // `members` is the mistake this ban exists to catch: the two would agree on
    // an unrotated corpus and come apart on a skewed or mirrored one.
    const readable = new Set<PropertyKey>(['bounds']);
    const guarded = new Proxy(
      scopeWith(ORIENTED_PAIR, ORIENTED_PAIR_AABB, ORIENTED_PAIR_ORIENTATION),
      {
        get(target, property, receiver) {
          if (!readable.has(property)) {
            throw new Error(`scopePivot read scope.${String(property)}`);
          }
          return Reflect.get(target, property, receiver);
        },
      },
    );
    expect(() => scopePivot(guarded)).not.toThrow();
  });
});

describe('scopePivot is a pure read of the snapshot', () => {
  it('never writes to the scope it is given', () => {
    // The scope is built once and fed back on every pointer-move frame, so a
    // pivot that wrote to it would make the point drift mid-drag.
    const scope = scopeWith(ORIENTED_PAIR, ORIENTED_PAIR_AABB, ORIENTED_PAIR_ORIENTATION);
    Object.freeze(scope);
    Object.freeze(scope.bounds);

    expect(() => scopePivot(scope)).not.toThrow();
    expect(scope.bounds.x).toBe(ORIENTED_PAIR_AABB.x);
  });

  it('returns the same point when called repeatedly', () => {
    const scope = scopeWith(ORIENTED_PAIR, boxAt({ x: 12, y: -7 }), ORIENTED_PAIR_ORIENTATION);
    expect(scopePivot(scope)).toEqual({ x: 12, y: -7 });
    expect(scopePivot(scope)).toEqual(scopePivot(scope));
  });
});
