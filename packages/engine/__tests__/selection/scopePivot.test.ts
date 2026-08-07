import { describe, expect, it } from 'vitest';
import { scopePivot } from '../../src/selection/scopePivot';
import { resolveScopes } from '../../src/selection/resolveScopes';
import { IDENTITY_AFFINE } from '../../src/geometry';
import { createNode } from '../../src/nodes/factory';
import { createStandaloneSceneGraph } from '../../src/testing';
import {
  ORIENTED_PAIR,
  ORIENTED_PAIR_AABB_CENTRE,
  ORIENTED_PAIR_ORIENTATION,
  ORIENTED_PAIR_PIVOT,
  type MemberSpec,
} from './_orientedPair';
import { ROTATE_TWO_IN_ONE_PARENT, ROTATE_TWO_SCOPES } from './__goldens__/scopeTransforms';
import type { Scope } from '../../src/selection/types';
import type { BaseNode } from '../../src/nodes/types';

/**
 * A scope carrying nothing but its members and its orientation.
 *
 * `bounds` is deliberately a ZERO BOX: the pivot is measured from the members,
 * and a pivot that reached for `bounds` instead would answer `(0, 0)` here
 * rather than quietly agreeing with the right value.
 */
function scopeWith(members: readonly MemberSpec[], orientation = 0): Scope {
  return {
    parentId: 'f1',
    members: members.map((m) => ({ id: m.id, transform: { ...m } })),
    parentWorld: IDENTITY_AFFINE,
    bounds: { x: 0, y: 0, width: 0, height: 0 },
    orientation,
  };
}

/**
 * The same members, but resolved through the real pipeline so the scope carries
 * the `bounds` PRODUCTION would give it. The bit-identity claim below is only
 * worth anything against that value, not against one the test computed itself.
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
  it('centres probe R1 on the pair box', () => {
    const g = ROTATE_TWO_IN_ONE_PARENT;
    expect(scopePivot(scopeWith(g.members))).toEqual(g.pivot);
  });

  it('centres probe R5 scope A on its pair box', () => {
    const g = ROTATE_TWO_SCOPES.scopeA;
    expect(scopePivot(scopeWith(g.members))).toEqual(g.pivot);
  });

  it('puts a lone member on its own centre', () => {
    const g = ROTATE_TWO_SCOPES.scopeB;
    expect(scopePivot(scopeWith(g.members))).toEqual(g.pivot);
  });
});

/**
 * At orientation 0 the scope frame IS the parent frame, so the general
 * measurement has to collapse onto the plain AABB centre — and not merely to
 * within a tolerance. Every frozen audit value is a rotation-0 case, so any
 * drift here would quietly re-baseline all of them.
 *
 * Stated against the `bounds` the production `resolveScopes` produced, with
 * `toBe` (`Object.is`), because a claim that holds "to six places" would not
 * actually protect the goldens.
 */
const UNROTATED_CORPUS: ReadonlyArray<{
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
    name: 'members whose rotations DISAGREE, so the scope reports orientation 0',
    members: [
      { id: 'a', x: 100, y: 100, width: 100, height: 100, rotation: 22 },
      { id: 'b', x: 400, y: 100, width: 100, height: 100, rotation: 61 },
    ],
  },
];

describe('scopePivot at orientation zero is the centre of the scope bounds', () => {
  it.each(UNROTATED_CORPUS)('$name — bit for bit', ({ members }) => {
    const scope = resolvedScope(members);
    expect(scope.orientation).toBe(0);

    const pivot = scopePivot(scope);
    expect(pivot.x).toBe(scope.bounds.x + scope.bounds.width / 2);
    expect(pivot.y).toBe(scope.bounds.y + scope.bounds.height / 2);
  });
});

describe('scopePivot on a scope with a shared orientation', () => {
  it('measures the union in the SCOPE frame, not in the parent frame', () => {
    const pivot = scopePivot(scopeWith(ORIENTED_PAIR, ORIENTED_PAIR_ORIENTATION));
    expect(pivot.x).toBeCloseTo(ORIENTED_PAIR_PIVOT.x, 6);
    expect(pivot.y).toBeCloseTo(ORIENTED_PAIR_PIVOT.y, 6);
  });

  it('lands nowhere near the centre of the parent-space AABB', () => {
    // The point of the whole module: for a turned selection the box the user
    // grabs is oriented, and its centre is not the AABB's.
    const pivot = scopePivot(scopeWith(ORIENTED_PAIR, ORIENTED_PAIR_ORIENTATION));
    const gap = Math.hypot(
      pivot.x - ORIENTED_PAIR_AABB_CENTRE.x,
      pivot.y - ORIENTED_PAIR_AABB_CENTRE.y,
    );
    expect(gap).toBeGreaterThan(1);
  });

  it('follows a lone rotated member to its own centre', () => {
    // One member is its own oriented box, so its centre is the pivot whatever
    // angle it sits at.
    const pivot = scopePivot(
      scopeWith([{ id: 'a', x: 150, y: 150, width: 100, height: 100, rotation: 37 }], 37),
    );
    expect(pivot.x).toBeCloseTo(200, 9);
    expect(pivot.y).toBeCloseTo(200, 9);
  });

  it('agrees with the AABB centre again when the layout is SYMMETRIC', () => {
    // Not a property worth having — a statement about what a fixture can prove.
    // Two equal squares placed symmetrically put both centres on the same point
    // at every orientation, which is why the discriminating pair above is
    // lopsided. A symmetric fixture would pass against either pivot.
    const symmetric = scopeWith(
      [
        { id: 'a', x: 0, y: 0, width: 100, height: 100, rotation: 30 },
        { id: 'b', x: 200, y: 0, width: 100, height: 100, rotation: 30 },
      ],
      30,
    );
    const pivot = scopePivot(symmetric);
    expect(pivot.x).toBeCloseTo(150, 6);
    expect(pivot.y).toBeCloseTo(50, 6);
  });
});

describe('scopePivot reads nothing but the members and the orientation', () => {
  it('never touches bounds, the parent or the parent affine', () => {
    // `bounds` is the AABB in PARENT space. Reading it is exactly the mistake
    // this module exists to avoid, so the ban is enforced rather than described.
    const readable = new Set<PropertyKey>(['members', 'orientation']);
    const guarded = new Proxy(scopeWith(ORIENTED_PAIR, ORIENTED_PAIR_ORIENTATION), {
      get(target, property, receiver) {
        if (!readable.has(property)) {
          throw new Error(`scopePivot read scope.${String(property)}`);
        }
        return Reflect.get(target, property, receiver);
      },
    });
    expect(() => scopePivot(guarded)).not.toThrow();
  });
});

describe('scopePivot is a pure read of the snapshot', () => {
  it('never writes to the scope it is given', () => {
    // The scope is built once and fed back on every pointer-move frame, so a
    // pivot that wrote to it would make the point drift mid-drag.
    const scope = scopeWith(ORIENTED_PAIR, ORIENTED_PAIR_ORIENTATION);
    Object.freeze(scope);
    Object.freeze(scope.members);
    for (const member of scope.members) Object.freeze(member.transform);

    expect(() => scopePivot(scope)).not.toThrow();
    expect(scope.members[0]!.transform.x).toBe(0);
  });

  it('returns the same point when called repeatedly', () => {
    const scope = scopeWith(ORIENTED_PAIR, ORIENTED_PAIR_ORIENTATION);
    expect(scopePivot(scope)).toEqual(scopePivot(scope));
  });
});
