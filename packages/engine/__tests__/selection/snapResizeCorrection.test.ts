import { describe, expect, it } from 'vitest';
import { applyScopeTransform } from '../../src/selection/applyScopeTransform';
import { resizeScope } from '../../src/selection/resizeScope';
import { snapResizeCorrection } from '../../src/selection/snapResizeCorrection';
import type {
  ScopePlacement,
  ScopeSelectionBox,
} from '../../src/selection/types';
import { getFreeEdges } from '../../src/snapping/getFreeEdges';
import type { SnapTarget } from '../../src/snapping/types';
import {
  concatAffine,
  invertAffine,
  mapAffineVector,
  rotationAffine,
  translateAffine,
  IDENTITY_AFFINE,
  type Affine2D,
  type HandlePosition,
  type Point,
} from '../../src/geometry';
import type { TransformComponent } from '../../src/nodes/types';
import type { CarriedMember, Scope } from '../../src/selection/types';

/** A member's transform plus the id it is filed under. */
interface MemberSpec extends TransformComponent {
  readonly id: string;
}

/** Nothing here is square and nothing is centred on anything else — a symmetric
 *  fixture collapses the edge, centre and opposite-edge candidates onto the same
 *  coordinate and lets the wrong one pass. */
function scopeOf(
  members: readonly MemberSpec[],
  options: {
    readonly parentWorld?: Affine2D;
    readonly carried?: readonly CarriedMember[];
  } = {},
): Scope {
  const xs = members.flatMap((m) => [m.x, m.x + m.width]);
  const ys = members.flatMap((m) => [m.y, m.y + m.height]);
  return {
    parentId: 'p',
    members: members.map((m) => ({ id: m.id, transform: { ...m } })),
    carried: options.carried ?? [],
    parentWorld: options.parentWorld ?? IDENTITY_AFFINE,
    bounds: {
      x: Math.min(...xs),
      y: Math.min(...ys),
      width: Math.max(...xs) - Math.min(...xs),
      height: Math.max(...ys) - Math.min(...ys),
    },
    orientation: 0,
  };
}

function selectionBox(scope: Scope): ScopeSelectionBox {
  return {
    width: scope.bounds.width,
    height: scope.bounds.height,
    boxToParent: translateAffine(scope.bounds.x, scope.bounds.y),
  };
}

/** The gesture, up to but not including the correction: one matrix per scope,
 *  in that scope's parent space, from a WORLD drag. */
function placementsFor(
  scopes: readonly Scope[],
  handle: HandlePosition,
  delta: Point,
  anchor: 'opposite' | 'center' = 'opposite',
  coupling: 'free' | 'uniform' = 'free',
): ScopePlacement[] {
  return scopes.map((scope) => ({
    scope,
    matrix: resizeScope({
      handle,
      delta: mapAffineVector(invertAffine(scope.parentWorld), delta),
      anchor,
      coupling,
      box: selectionBox(scope),
    }),
  }));
}

/** Where the corrected gesture actually lands one member, in WORLD space. */
function landed(
  placement: ScopePlacement,
  correction: Affine2D,
  id: string,
): TransformComponent {
  const toParent = invertAffine(placement.scope.parentWorld);
  const inScope = concatAffine(
    toParent,
    concatAffine(correction, placement.scope.parentWorld),
  );
  const patch = applyScopeTransform(
    placement.scope,
    concatAffine(inScope, placement.matrix),
  ).get(id) as TransformComponent;
  // The parent is a pure translation everywhere this runs, so world is local
  // plus the parent's offset.
  return {
    ...patch,
    x: patch.x + placement.scope.parentWorld.tx,
    y: patch.y + placement.scope.parentWorld.ty,
  };
}

const NO_TARGETS: SnapTarget[] = [];
const THRESHOLD = 6;

describe('snapResizeCorrection', () => {
  it.each([0, -2, 0.001])(
    'rejects a corner at x%s that collapses or crosses the fixed edge',
    (x) => {
      const scope = scopeOf([
        { id: 'a', x: 0, y: 0, width: 100, height: 20, rotation: 0 },
      ]);
      const placements = placementsFor([scope], 'se', { x: -98, y: 0 });
      const result = snapResizeCorrection(
        placements,
        getFreeEdges('se', false),
        [
          {
            kind: 'object',
            id: 'edge',
            bounds: { x: 1, y: 200, width: 20, height: 20 },
          },
          {
            kind: 'frame',
            id: 'corner',
            bounds: { x, y: 20, width: 50, height: 50 },
          },
        ],
        5,
      );
      expect(landed(placements[0]!, result.correction, 'a').width).toBeCloseTo(
        1,
        9,
      );
      expect(result.guides).not.toContainEqual(
        expect.objectContaining({ axis: 'x', sourceId: 'corner' }),
      );
    },
  );

  it.each(['free', 'uniform'] as const)(
    'rejects collapse during centered %s resize',
    (coupling) => {
      const scope = scopeOf([
        { id: 'a', x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      ]);
      const placements = placementsFor(
        [scope],
        'se',
        { x: -49, y: -49 },
        'center',
        coupling,
      );
      const result = snapResizeCorrection(
        placements,
        getFreeEdges('se', true),
        [
          {
            kind: 'frame',
            id: 'corner',
            bounds: { x: 50, y: 50, width: 100, height: 100 },
          },
        ],
        5,
        coupling,
      );
      const box = landed(placements[0]!, result.correction, 'a');
      expect(box.width).toBeGreaterThan(0);
      expect(box.height).toBeGreaterThan(0);
      expect(box.x + box.width / 2).toBeCloseTo(50, 9);
      expect(result.guides.every((guide) => guide.value === 50)).toBe(true);
    },
  );

  it('returns the identity and no guides when nothing is in range', () => {
    const scope = scopeOf([
      { id: 'a', x: 100, y: 50, width: 137, height: 61, rotation: 0 },
    ]);
    const result = snapResizeCorrection(
      placementsFor([scope], 'e', { x: 40, y: 0 }),
      getFreeEdges('e', false),
      NO_TARGETS,
      THRESHOLD,
    );
    expect(result.correction).toEqual(IDENTITY_AFFINE);
    expect(result.guides).toEqual([]);
  });

  it('puts the dragged edge exactly on a target within the threshold', () => {
    // 100 + 137 = 237, dragged +40 lands the right edge at 277; the target's
    // left edge is at 280, three units away and inside the threshold.
    const scope = scopeOf([
      { id: 'a', x: 100, y: 50, width: 137, height: 61, rotation: 0 },
    ]);
    const targets: SnapTarget[] = [
      {
        kind: 'object',
        id: 't',
        bounds: { x: 280, y: 400, width: 20, height: 20 },
      },
    ];
    const placements = placementsFor([scope], 'e', { x: 40, y: 0 });

    const { correction, guides } = snapResizeCorrection(
      placements,
      getFreeEdges('e', false),
      targets,
      THRESHOLD,
    );

    const box = landed(placements[0]!, correction, 'a');
    expect(box.x + box.width).toBeCloseTo(280, 9);
    // The anchored edge does not move.
    expect(box.x).toBeCloseTo(100, 9);
    expect(guides).toContainEqual(
      expect.objectContaining({ axis: 'x', value: 280, sourceId: 't' }),
    );
  });

  it('leaves an out-of-range target alone', () => {
    const scope = scopeOf([
      { id: 'a', x: 100, y: 50, width: 137, height: 61, rotation: 0 },
    ]);
    const targets: SnapTarget[] = [
      {
        kind: 'object',
        id: 't',
        bounds: { x: 300, y: 400, width: 20, height: 20 },
      },
    ];
    const placements = placementsFor([scope], 'e', { x: 40, y: 0 });

    const { correction, guides } = snapResizeCorrection(
      placements,
      getFreeEdges('e', false),
      targets,
      THRESHOLD,
    );

    expect(correction).toEqual(IDENTITY_AFFINE);
    expect(guides).toEqual([]);
    expect(landed(placements[0]!, correction, 'a').width).toBeCloseTo(177, 9);
  });

  it('measures ONE correction over the whole selection and gives it to every scope', () => {
    // Two scopes under different parents, each growing from its own anchor. The
    // union's right edge is the FAR one, so the near scope must take a
    // correction it would never have computed for itself — which is the case a
    // per-scope answer gets wrong.
    const near = scopeOf(
      [{ id: 'a', x: 0, y: 0, width: 100, height: 40, rotation: 0 }],
      {
        parentWorld: translateAffine(100, 50),
      },
    );
    const far = scopeOf(
      [{ id: 'b', x: 0, y: 0, width: 60, height: 30, rotation: 0 }],
      {
        parentWorld: translateAffine(400, 90),
      },
    );
    // near right edge → 100 + 100 + 20 = 220; far right edge → 400 + 60 + 20*(60/60)… the
    // drag grows each by its own ratio, so the union's right edge is the far one.
    const placements = placementsFor([near, far], 'e', { x: 20, y: 0 });
    const uncorrectedFar = landed(placements[1]!, IDENTITY_AFFINE, 'b');
    const targets: SnapTarget[] = [
      {
        kind: 'object',
        id: 't',
        bounds: {
          x: uncorrectedFar.x + uncorrectedFar.width + 4,
          y: 900,
          width: 10,
          height: 10,
        },
      },
    ];

    const { correction, guides } = snapResizeCorrection(
      placements,
      getFreeEdges('e', false),
      targets,
      THRESHOLD,
    );

    expect(guides).toHaveLength(1);
    // The far scope lands on the guide…
    const farBox = landed(placements[1]!, correction, 'b');
    expect(farBox.x + farBox.width).toBeCloseTo(targets[0]!.bounds.x, 9);

    // …and the near one takes the SAME correction, by exactly the amount the
    // union stretched. Derived from the union rather than restated: the union's
    // left edge is the near scope's anchored one and its right edge is the far
    // scope's, so the whole selection grows by the ratio between where that
    // right edge landed and where the drag had put it.
    const uncorrectedNear = landed(placements[0]!, IDENTITY_AFFINE, 'a');
    const uncorrectedRight = uncorrectedFar.x + uncorrectedFar.width;
    const unionFactor =
      (targets[0]!.bounds.x - uncorrectedNear.x) /
      (uncorrectedRight - uncorrectedNear.x);
    // Not vacuous: the correction really is a stretch, not a no-op.
    expect(unionFactor).toBeGreaterThan(1);

    const nearBox = landed(placements[0]!, correction, 'a');
    expect(nearBox.width).toBeCloseTo(uncorrectedNear.width * unionFactor, 9);
    expect(nearBox.x).toBeCloseTo(uncorrectedNear.x, 9);
  });

  it('snaps the CENTRE when Alt frees both edges — a correction a delta could not express', () => {
    // With the centre anchored the box grows both ways and its middle never
    // moves, so landing it on a target is a TRANSLATION. Correcting the drag
    // could never produce one; correcting the matrix does.
    const scope = scopeOf([
      { id: 'a', x: 100, y: 50, width: 137, height: 61, rotation: 0 },
    ]);
    const centreX = 100 + 137 / 2;
    const targets: SnapTarget[] = [
      {
        kind: 'object',
        id: 't',
        bounds: { x: centreX + 3, y: 900, width: 0, height: 10 },
      },
    ];
    const placements = placementsFor([scope], 'e', { x: 20, y: 0 }, 'center');

    const { correction, guides } = snapResizeCorrection(
      placements,
      getFreeEdges('e', true),
      targets,
      THRESHOLD,
    );

    const box = landed(placements[0]!, correction, 'a');
    expect(box.x + box.width / 2).toBeCloseTo(centreX + 3, 9);
    expect(guides).toHaveLength(1);
  });

  it('refuses to correct a TURNED member, target in range or not', () => {
    // An axis-aligned correction composed onto a turned box shears it — a resize
    // the user did not ask for, produced by a guide they were only aiming at.
    const scope = scopeOf([
      { id: 'a', x: 100, y: 50, width: 137, height: 61, rotation: 27 },
    ]);
    const placements = placementsFor([scope], 'e', { x: 40, y: 0 });
    const box = landed(placements[0]!, IDENTITY_AFFINE, 'a');
    const targets: SnapTarget[] = [
      {
        kind: 'object',
        id: 't',
        bounds: { x: box.x + box.width + 2, y: 900, width: 10, height: 10 },
      },
    ];

    const result = snapResizeCorrection(
      placements,
      getFreeEdges('e', false),
      targets,
      THRESHOLD,
    );

    expect(result.correction).toEqual(IDENTITY_AFFINE);
    expect(result.guides).toEqual([]);
  });

  it('refuses to correct a SHEARED member', () => {
    const scope = scopeOf([
      { id: 'a', x: 100, y: 50, width: 137, height: 61, rotation: 0, skew: 19 },
    ]);
    const placements = placementsFor([scope], 'e', { x: 40, y: 0 });
    const targets: SnapTarget[] = [
      {
        kind: 'object',
        id: 't',
        bounds: { x: 279, y: 900, width: 10, height: 10 },
      },
    ];

    expect(
      snapResizeCorrection(
        placements,
        getFreeEdges('e', false),
        targets,
        THRESHOLD,
      ).correction,
    ).toEqual(IDENTITY_AFFINE);
  });

  it('refuses to correct under a TURNED parent, whose axes are not the world axes', () => {
    const scope = scopeOf(
      [{ id: 'a', x: 100, y: 50, width: 137, height: 61, rotation: 0 }],
      {
        parentWorld: rotationAffine(27),
      },
    );
    const placements = placementsFor([scope], 'e', { x: 40, y: 0 });
    const targets: SnapTarget[] = [
      {
        kind: 'object',
        id: 't',
        bounds: { x: 279, y: 900, width: 10, height: 10 },
      },
    ];

    expect(
      snapResizeCorrection(
        placements,
        getFreeEdges('e', false),
        targets,
        THRESHOLD,
      ).correction,
    ).toEqual(IDENTITY_AFFINE);
  });

  it('refuses to correct when a CARRIED descendant is turned', () => {
    // The correction lands on the carried subtree too, so an eligible container
    // is not enough.
    const scope = scopeOf(
      [{ id: 'a', x: 100, y: 50, width: 137, height: 61, rotation: 0 }],
      {
        carried: [
          {
            id: 'k',
            containerId: 'a',
            transform: { x: 5, y: 7, width: 20, height: 10, rotation: 27 },
          },
        ],
      },
    );
    const placements = placementsFor([scope], 'e', { x: 40, y: 0 });
    const targets: SnapTarget[] = [
      {
        kind: 'object',
        id: 't',
        bounds: { x: 279, y: 900, width: 10, height: 10 },
      },
    ];

    expect(
      snapResizeCorrection(
        placements,
        getFreeEdges('e', false),
        targets,
        THRESHOLD,
      ).correction,
    ).toEqual(IDENTITY_AFFINE);
  });

  it('still corrects a MIRRORED member — a reflection does not turn its box', () => {
    const scope = scopeOf([
      {
        id: 'a',
        x: 100,
        y: 50,
        width: 137,
        height: 61,
        rotation: 0,
        flipHorizontal: true,
      },
    ]);
    const targets: SnapTarget[] = [
      {
        kind: 'object',
        id: 't',
        bounds: { x: 280, y: 900, width: 10, height: 10 },
      },
    ];
    const placements = placementsFor([scope], 'e', { x: 40, y: 0 });

    const { correction } = snapResizeCorrection(
      placements,
      getFreeEdges('e', false),
      targets,
      THRESHOLD,
    );

    const box = landed(placements[0]!, correction, 'a');
    expect(box.x + box.width).toBeCloseTo(280, 9);
    expect(box.flipHorizontal).toBe(true);
  });

  it('has nothing to correct for an empty placement list', () => {
    expect(
      snapResizeCorrection([], getFreeEdges('e', false), NO_TARGETS, THRESHOLD),
    ).toEqual({
      correction: IDENTITY_AFFINE,
      guides: [],
    });
  });
});

describe('snapResizeCorrection — uniform coupling (Shift)', () => {
  const member = {
    id: 'a',
    x: 100,
    y: 50,
    width: 137,
    height: 61,
    rotation: 0,
  };
  const ratio = member.width / member.height;

  it('snaps a corner drag onto a target without breaking the proportions', () => {
    const scope = scopeOf([member]);
    // Uniform +40 on x lands the right edge at 277; the target sits at 280.
    const placements = placementsFor(
      [scope],
      'se',
      { x: 40, y: 40 / ratio },
      'opposite',
      'uniform',
    );
    const targets: SnapTarget[] = [
      {
        kind: 'object',
        id: 't',
        bounds: { x: 280, y: 900, width: 20, height: 20 },
      },
    ];

    const { correction, guides } = snapResizeCorrection(
      placements,
      getFreeEdges('se', false),
      targets,
      THRESHOLD,
      'uniform',
    );

    const box = landed(placements[0]!, correction, 'a');
    expect(box.x + box.width).toBeCloseTo(280, 9);
    expect(box.width / box.height).toBeCloseTo(ratio, 9);
    expect(box.x).toBeCloseTo(100, 9);
    expect(box.y).toBeCloseTo(50, 9);
    expect(guides).toMatchObject([{ axis: 'x', value: 280, sourceId: 't' }]);
  });

  it('scales an edge drag about the perpendicular centre, as the resize itself does', () => {
    const scope = scopeOf([member]);
    const placements = placementsFor(
      [scope],
      'e',
      { x: 40, y: 0 },
      'opposite',
      'uniform',
    );
    const uncorrected = landed(placements[0]!, IDENTITY_AFFINE, 'a');
    const targets: SnapTarget[] = [
      {
        kind: 'object',
        id: 't',
        bounds: { x: 280, y: 900, width: 20, height: 20 },
      },
    ];

    const { correction } = snapResizeCorrection(
      placements,
      getFreeEdges('e', false),
      targets,
      THRESHOLD,
      'uniform',
    );

    const box = landed(placements[0]!, correction, 'a');
    expect(box.x + box.width).toBeCloseTo(280, 9);
    expect(box.width / box.height).toBeCloseTo(ratio, 9);
    expect(box.y + box.height / 2).toBeCloseTo(
      uncorrected.y + uncorrected.height / 2,
      9,
    );
  });

  it('follows the nearer target when both axes are in range', () => {
    const scope = scopeOf([member]);
    const placements = placementsFor(
      [scope],
      'se',
      { x: 40, y: 40 / ratio },
      'opposite',
      'uniform',
    );
    const uncorrected = landed(placements[0]!, IDENTITY_AFFINE, 'a');
    const bottom = uncorrected.y + uncorrected.height;
    // x target 3 units away, y target 5 units away: x must win.
    const targets: SnapTarget[] = [
      {
        kind: 'object',
        id: 'tx',
        bounds: { x: 280, y: 900, width: 20, height: 20 },
      },
      {
        kind: 'object',
        id: 'ty',
        bounds: { x: 900, y: bottom + 5, width: 20, height: 20 },
      },
    ];

    const { correction, guides } = snapResizeCorrection(
      placements,
      getFreeEdges('se', false),
      targets,
      THRESHOLD,
      'uniform',
    );

    const box = landed(placements[0]!, correction, 'a');
    expect(box.x + box.width).toBeCloseTo(280, 9);
    expect(box.width / box.height).toBeCloseTo(ratio, 9);
    expect(guides.every(({ axis }) => axis === 'x')).toBe(true);
  });

  it('keeps the guide when the drag lands exactly on the target', () => {
    const scope = scopeOf([member]);
    const placements = placementsFor(
      [scope],
      'se',
      { x: 43, y: 43 / ratio },
      'opposite',
      'uniform',
    );
    const targets: SnapTarget[] = [
      {
        kind: 'object',
        id: 't',
        bounds: { x: 280, y: 900, width: 20, height: 20 },
      },
    ];

    const { correction, guides } = snapResizeCorrection(
      placements,
      getFreeEdges('se', false),
      targets,
      THRESHOLD,
      'uniform',
    );

    expect(
      landed(placements[0]!, correction, 'a').x +
        landed(placements[0]!, correction, 'a').width,
    ).toBeCloseTo(280, 9);
    expect(guides).toMatchObject([{ axis: 'x', value: 280, sourceId: 't' }]);
  });

  it('keeps the centre fixed when Option anchors it', () => {
    const scope = scopeOf([member]);
    const placements = placementsFor(
      [scope],
      'se',
      { x: 20, y: 0 },
      'center',
      'uniform',
    );
    const uncorrected = landed(placements[0]!, IDENTITY_AFFINE, 'a');
    const right = uncorrected.x + uncorrected.width;
    const targets: SnapTarget[] = [
      {
        kind: 'object',
        id: 't',
        bounds: { x: right + 3, y: 900, width: 20, height: 20 },
      },
    ];

    const { correction } = snapResizeCorrection(
      placements,
      getFreeEdges('se', true),
      targets,
      THRESHOLD,
      'uniform',
    );

    const box = landed(placements[0]!, correction, 'a');
    expect(box.x + box.width).toBeCloseTo(right + 3, 9);
    expect(box.width / box.height).toBeCloseTo(ratio, 9);
    expect(box.x + box.width / 2).toBeCloseTo(member.x + member.width / 2, 9);
    expect(box.y + box.height / 2).toBeCloseTo(member.y + member.height / 2, 9);
  });
});

it('rejects a frame corner incompatible with proportional resize before ranking closer edges', () => {
  const member = { id: 'a', x: 0, y: 0, width: 100, height: 50, rotation: 0 };
  const placements = placementsFor(
    [scopeOf([member])],
    'se',
    { x: 0, y: 0 },
    'opposite',
    'uniform',
  );
  const targets: SnapTarget[] = [
    {
      kind: 'frame',
      id: 'frame',
      bounds: { x: 0, y: 0, width: 104, height: 54 },
    },
    {
      kind: 'object',
      id: 'near',
      bounds: { x: 101, y: 900, width: 20, height: 20 },
    },
  ];
  const result = snapResizeCorrection(
    placements,
    getFreeEdges('se', false),
    targets,
    5,
    'uniform',
  );
  const box = landed(placements[0]!, result.correction, 'a');
  expect(box.width).toBeCloseTo(101);
  expect(box.height).toBeCloseTo(50.5);
  expect(result.guides).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ axis: 'x', value: 101, sourceId: 'near' }),
    ]),
  );
});
