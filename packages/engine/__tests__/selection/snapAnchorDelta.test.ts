import { describe, expect, it } from 'vitest';
import { snapAnchorDelta } from '../../src/selection/snapAnchorDelta';
import { SELECTION_ROTATION_SNAP_DEGREES } from '../../src/selection/measured';
import { SNAP_ANCHOR_CASES } from './__goldens__/scopeTransforms';
import { IDENTITY_AFFINE } from '../../src/geometry';
import type { Scope } from '../../src/selection/types';

/**
 * A scope carrying nothing but its orientation.
 *
 * `members`, `bounds`, `parentId` and `parentWorld` are deliberately empty:
 * the snap rule consumes the orientation and the raw delta and nothing else,
 * which the proxy test at the bottom of this file states outright.
 */
const anchorWith = (orientation: number): Scope => ({
  parentId: null,
  members: [],
  carried: [],
  parentWorld: IDENTITY_AFFINE,
  bounds: { x: 0, y: 0, width: 0, height: 0 },
  orientation,
});

const STEP = SELECTION_ROTATION_SNAP_DEGREES;

describe('snapAnchorDelta', () => {
  it('uses the measured 15-degree rotation snap interval', () => {
    expect(SELECTION_ROTATION_SNAP_DEGREES).toBe(15);
  });

  it.each(SNAP_ANCHOR_CASES)(
    'probe $probe: orientation $anchorOrientation + raw $rawDeltaDeg snaps to $expectedDeltaDeg',
    ({ anchorOrientation, rawDeltaDeg, expectedDeltaDeg }) => {
      expect(
        snapAnchorDelta(anchorWith(anchorOrientation), rawDeltaDeg),
      ).toBeCloseTo(expectedDeltaDeg, 9);
    },
  );

  it('snaps the resulting orientation, not the delta', () => {
    // From 29 degrees the stop at 30 is one degree away, so the delta is +1 and
    // there is no dead zone. Snapping the BARE delta would round +2 down to 0
    // and the selection would not move at all.
    expect(snapAnchorDelta(anchorWith(29), 2)).toBeCloseTo(1, 9);
  });

  it('handles a negative raw delta symmetrically', () => {
    expect(snapAnchorDelta(anchorWith(23), -5)).toBeCloseTo(-8, 9);
  });

  it('lands on a multiple of the configured step', () => {
    const anchor = anchorWith(7);
    const result = 7 + snapAnchorDelta(anchor, 40);
    expect(Math.abs(result / STEP - Math.round(result / STEP))).toBeLessThan(
      1e-9,
    );
  });
});

describe('snapAnchorDelta across the sign of the orientation', () => {
  /**
   * The mirror image of golden probe R3 (orientation 7, raw 6, delta 8). The
   * frozen cases only ever measure a POSITIVE anchor orientation, so nothing in
   * them distinguishes `Math.round` from a floor- or truncation-based
   * remainder, which disagree once the sum goes negative.
   */
  it('snaps a negative orientation to the nearest stop below it', () => {
    expect(snapAnchorDelta(anchorWith(-7), -6)).toBeCloseTo(-8, 9);
  });

  it('pulls a negative orientation UP when the nearer stop is above it', () => {
    // -8 + 1 = -7, which is 7 from the stop at 0 and 8 from the stop at -15, so
    // it snaps UP and the delta is +8 from a NEGATIVE raw neighbourhood. The
    // case above snaps DOWN from a negative orientation; both directions have
    // to work, and a sign-dependent branch gets one of them wrong.
    expect(snapAnchorDelta(anchorWith(-8), 1)).toBeCloseTo(8, 9);
  });
});

/**
 * Exactly halfway between two stops.
 *
 * The tie rule is a DECISION, not a measurement — no probe pinned it down, and
 * the two obvious implementations disagree: rounding half toward +infinity
 * (what `Math.round` does) is monotonic, while rounding half AWAY FROM ZERO
 * makes the stop straddling zero twice as wide as every other one. These cases
 * pin the monotonic rule: a tie always resolves to the HIGHER stop, on both
 * sides of zero.
 */
const TIE_CASES: ReadonlyArray<{
  readonly name: string;
  readonly orientation: number;
  readonly rawDeltaDeg: number;
  readonly expectedDeltaDeg: number;
}> = [
  {
    name: 'a tie above zero goes up',
    orientation: 0,
    rawDeltaDeg: STEP / 2,
    expectedDeltaDeg: STEP,
  },
  {
    name: 'a tie below zero goes up as well, toward zero',
    orientation: 0,
    rawDeltaDeg: -STEP / 2,
    expectedDeltaDeg: 0,
  },
  {
    name: 'a tie below a negative orientation goes up',
    orientation: -2 * STEP,
    rawDeltaDeg: -STEP / 2,
    expectedDeltaDeg: 0,
  },
  {
    name: 'a tie above a positive orientation goes up',
    orientation: STEP,
    rawDeltaDeg: STEP / 2,
    expectedDeltaDeg: STEP,
  },
];

describe('snapAnchorDelta resolves a tie toward the higher stop', () => {
  it.each(TIE_CASES)(
    '$name',
    ({ orientation, rawDeltaDeg, expectedDeltaDeg }) => {
      expect(snapAnchorDelta(anchorWith(orientation), rawDeltaDeg)).toBeCloseTo(
        expectedDeltaDeg,
        9,
      );
    },
  );
});

/**
 * One contract over a corpus, derived entirely from the configured step: the
 * orientation the anchor ENDS UP at is the stop NEAREST to where the raw drag
 * pointed.
 *
 * Stated as two claims that together mean "nearest": the result sits on a
 * multiple of the step, and it is no further than half a step from the raw
 * target. Neither restates the implementation's arithmetic, and both follow the
 * constant rather than the frozen goldens — so retuning the interval
 * leaves this suite meaningful instead of merely passing.
 */
const CORPUS_ORIENTATIONS = [
  -370, -45, -37, -7, 0, 7, 23, 29, 179, 360,
] as const;
const CORPUS_RAW_DELTAS = [-95.5, -40, -13, -1, 0, 1, 13, 40, 95.5] as const;

describe('snapAnchorDelta lands on the stop nearest the raw target', () => {
  it('over a corpus of orientations and raw deltas', () => {
    for (const orientation of CORPUS_ORIENTATIONS) {
      for (const rawDeltaDeg of CORPUS_RAW_DELTAS) {
        const where = `orientation ${orientation}, raw ${rawDeltaDeg}`;
        const target = orientation + rawDeltaDeg;
        const result =
          orientation + snapAnchorDelta(anchorWith(orientation), rawDeltaDeg);
        const stops = result / STEP;

        expect(
          Math.abs(stops - Math.round(stops)),
          `${where}: ${result} is off the grid`,
        ).toBeLessThan(1e-9);
        expect(
          Math.abs(target - result),
          `${where}: ${result} is not the nearest stop`,
        ).toBeLessThanOrEqual(STEP / 2 + 1e-9);
      }
    }
  });
});

/**
 * A scope is built ONCE per gesture and stays immutable until it ends (see the
 * contract on `Scope`), because the same object is fed back in on every
 * pointer-move frame. A snap that wrote its result onto the anchor would make
 * the orientation ratchet: frame two would snap from an already-snapped angle,
 * and the rotation would run away from the cursor.
 *
 * `readonly` states this at compile time, but it is erased at runtime, so it
 * cannot catch a write made through a cast. Freezing does.
 */
describe('snapAnchorDelta leaves the anchor untouched', () => {
  it('never writes to the scope it is given', () => {
    const anchor = Object.freeze(anchorWith(7));

    // Module code is strict, so a write to a frozen field throws here rather
    // than failing silently.
    expect(() => snapAnchorDelta(anchor, 6)).not.toThrow();
    expect(snapAnchorDelta(anchor, 6)).toBeCloseTo(8, 9);
    expect(anchor.orientation).toBe(7);
  });

  it('returns the same delta when called repeatedly with the same input', () => {
    // The frame-by-frame call pattern: a fresh raw delta against an anchor that
    // must still be the one the gesture started with.
    const anchor = anchorWith(7);
    const first = snapAnchorDelta(anchor, 6);

    expect(snapAnchorDelta(anchor, 6)).toBeCloseTo(first, 9);
    expect(snapAnchorDelta(anchor, 6)).toBeCloseTo(first, 9);
  });
});

describe('snapAnchorDelta reads nothing but the orientation', () => {
  it('never touches the members, the bounds or the parent', () => {
    // The snap rule is about the scope's ANGLE. Reaching for `bounds` — the
    // pivot's home — or for `members` would couple it to a gesture it does not
    // own, and would make it undefined for a scope whose box is empty.
    const orientationOnly = new Proxy(anchorWith(7), {
      get(target, property, receiver) {
        if (property !== 'orientation') {
          throw new Error(`snapAnchorDelta read scope.${String(property)}`);
        }
        return Reflect.get(target, property, receiver);
      },
    });
    expect(() => snapAnchorDelta(orientationOnly, 6)).not.toThrow();
  });
});
