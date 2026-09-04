/**
 * fast-check arbitraries for the box-label placement model — the oriented boxes,
 * viewports and placement requests it is stated over.
 *
 * They live at the test root rather than beside one suite because two of them
 * read the same inputs: the placement invariants under `rendering/helpers/`, and
 * the chrome label TRANSPORT invariants under `render-core/chrome/`. Measuring
 * the wire over exactly the inputs the layout is measured over is what lets a
 * case that fails in one be carried straight to the other.
 *
 * Underscore-prefixed so Vitest's discovery glob ignores it (support code, not a
 * runnable spec).
 *
 * Validity is built into the generators rather than filtered afterwards: every
 * box is finite, has real width and height, and carries a shear well short of
 * the angle that would collapse it, so a generated case is always a case the
 * placement model is supposed to answer.
 */
import { fc } from '@fast-check/vitest';
import type { ViewportState } from '@repo/engine/geometry';
import type {
  EdgeAlign,
  LabelContentSize,
  OrientedLabelBox,
  VisualSide,
} from '../../src/rendering/helpers/boxLabelPlacement';

const coordinate = fc.double({
  min: -4000,
  max: 4000,
  noNaN: true,
  noDefaultInfinity: true,
});

/** Real extent: a box with a side of zero has no edge there to hang a label on. */
const extent = fc.double({
  min: 0.5,
  max: 4000,
  noNaN: true,
  noDefaultInfinity: true,
});

/** The full turn, in the engine's degrees. */
export const rotationDegrees = fc.double({
  min: -180,
  max: 180,
  noNaN: true,
  noDefaultInfinity: true,
});

/**
 * Representative shear. The engine's shear tilts the Y axis by this angle, so
 * ±90° would collapse the box to a line; ±60° is a heavy, still-representative
 * parallelogram.
 */
export const skewDegrees = fc.double({
  min: -60,
  max: 60,
  noNaN: true,
  noDefaultInfinity: true,
});

export const orientedLabelBox: fc.Arbitrary<OrientedLabelBox> = fc.record({
  x: coordinate,
  y: coordinate,
  width: extent,
  height: extent,
  rotation: rotationDegrees,
  skew: skewDegrees,
});

/** An unsheared box — the case the paired-overlay rules are stated over. */
export const rectangularLabelBox: fc.Arbitrary<OrientedLabelBox> = fc.record({
  x: coordinate,
  y: coordinate,
  width: extent,
  height: extent,
  rotation: rotationDegrees,
  skew: fc.constant(0),
});

export const viewportState: fc.Arbitrary<ViewportState> = fc.record({
  x: coordinate,
  y: coordinate,
  scale: fc.double({
    min: 0.02,
    max: 16,
    noNaN: true,
    noDefaultInfinity: true,
  }),
});

/**
 * The smallest pan the "far" branch below produces. It comfortably exceeds any
 * screen position `orientedLabelBox` and `viewportState` can produce together
 * (a ±4000 world coordinate at 16× is ±64000, plus a ±4000 pan and a label a
 * few hundred pixels long), so a label displaced by one lands entirely off any
 * plausible drawing surface — and stays there.
 */
export const FAR_OFF_SURFACE_PAN_PX = 2e5;

const farOffset = fc
  .tuple(
    fc.double({
      min: FAR_OFF_SURFACE_PAN_PX,
      max: 1e7,
      noNaN: true,
      noDefaultInfinity: true,
    }),
    fc.boolean(),
  )
  .map(([magnitude, negative]) => (negative ? -magnitude : magnitude));

/**
 * A pan to add to a viewport — ordinary, or one that carries the label clean
 * off the surface. The far branch is deliberate: "a partly-offscreen label
 * clips and never jumps back into view" is a claim about exactly the positions
 * a clamp would have been tempted to correct, so a generator that only ever
 * produced on-screen labels could not test it.
 */
export const offSurfacePan: fc.Arbitrary<{ x: number; y: number }> = fc.oneof(
  fc.record({ x: coordinate, y: coordinate }),
  fc.record({ x: farOffset, y: farOffset }),
);

export const visualSide: fc.Arbitrary<VisualSide> = fc.constantFrom(
  'top',
  'right',
  'bottom',
  'left',
);

export const edgeAlign: fc.Arbitrary<EdgeAlign> = fc.constantFrom(
  'start',
  'center',
  'end',
);

/** A positive outside clearance in CSS px — the metric zoom must never scale. */
export const gapPx = fc.double({
  min: 0.5,
  max: 40,
  noNaN: true,
  noDefaultInfinity: true,
});

/** The painted extent of a label: measured text, or a badge's padded shape. */
export const labelContentSize: fc.Arbitrary<LabelContentSize> = fc.record({
  width: fc.double({ min: 0, max: 600, noNaN: true, noDefaultInfinity: true }),
  height: fc.double({ min: 0, max: 80, noNaN: true, noDefaultInfinity: true }),
});
