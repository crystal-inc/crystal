/**
 * fast-check arbitraries for the chrome LABEL TRANSPORT invariants.
 *
 * Underscore-prefixed so Vitest's test-discovery glob ignores it (support code,
 * not a runnable spec).
 *
 * Validity is built into the generators rather than filtered afterwards:
 *
 * - every label carries a placement the production model actually RESOLVED, so
 *   its tangent and normal are genuine unit vectors off a real edge rather than
 *   two arbitrary numbers that happen to sit in a float field;
 * - every record count stays far inside the wire's u16 ceiling, so no case is
 *   rejected by `assertU16Count` instead of being answered;
 * - every generated string round-trips through UTF-8. `unit: 'grapheme'` never
 *   emits a lone surrogate, which `TextEncoder` would replace with U+FFFD — a
 *   loss no decoder could undo, and one that belongs to JavaScript's string
 *   model rather than to this wire.
 *
 * The box / side / align / gap / viewport generators are the ones the placement
 * model's own invariants are stated over: transport is measured against exactly
 * the inputs the layout is measured against, so a case that fails here can be
 * carried straight over to the sibling suite.
 */
import { fc } from '@fast-check/vitest';
import {
  resolveBoxLabelPlacement,
  type BoxLabelPlacement,
} from '../../../../src/rendering/helpers/boxLabelPlacement';
import type {
  FlatChromeBox,
  FlatChromeContourVertex,
  FlatChromeCursor,
  FlatChromeLabel,
  FlatChromeRect,
  FlatChromeSelection,
  FlatChromeSnapLine,
  FlatChromeState,
  FlatCornerHandles,
  FlatFocusDim,
  FlatLayoutGrid,
  FlatMeasureLine,
  FlatPathVertex,
  FlatPenGuide,
  FlatRemoteSelection,
} from '../../../../src/render-core/chrome/encodeChrome';
import {
  edgeAlign,
  gapPx,
  labelContentSize,
  orientedLabelBox,
  rotationDegrees,
  skewDegrees,
  viewportState,
  visualSide,
} from '../../../invariants/_boxLabelArbitraries';

// Forwarded so a spec reaches the layout generators and the transport ones
// through one module: transport is measured over exactly the inputs the
// placement model is measured over.
export {
  edgeAlign,
  gapPx,
  labelContentSize,
  orientedLabelBox,
  rotationDegrees,
  skewDegrees,
  viewportState,
  visualSide,
};

const coordinate = fc.double({
  min: -4000,
  max: 4000,
  noNaN: true,
  noDefaultInfinity: true,
});

const extent = fc.double({
  min: 0,
  max: 4000,
  noNaN: true,
  noDefaultInfinity: true,
});

const radians = fc.double({
  min: -Math.PI,
  max: Math.PI,
  noNaN: true,
  noDefaultInfinity: true,
});

/** 0xRRGGBBAA straight — the whole u32, so the high byte is exercised too. */
export const packedColor = fc.integer({ min: 0, max: 0xffffffff });

/**
 * A placement the production model resolved for a real box.
 *
 * `resolveBoxLabelPlacement` is non-null for every box this generator produces —
 * that is the first property of the sibling `box-label-placement.invariants`
 * suite, stated over this same generator — so the assertion here is a
 * restatement, not a new claim.
 */
export const resolvedPlacement: fc.Arbitrary<BoxLabelPlacement> = fc
  .record({
    box: orientedLabelBox,
    side: visualSide,
    align: edgeAlign,
    gap: gapPx,
  })
  .map(({ box, side, align, gap }) => {
    const placement = resolveBoxLabelPlacement(box, {
      side,
      align,
      gapPx: gap,
    });
    if (placement === null) {
      throw new Error('generator produced a box with no eligible edge');
    }
    return placement;
  });

/** Empty, ASCII, and multi-byte text — all three ride the same trailing blob. */
export const labelText: fc.Arbitrary<string> = fc.oneof(
  fc.constant(''),
  fc.string({ maxLength: 24 }),
  fc.string({ unit: 'grapheme', maxLength: 12 }),
);

/** A label record built from a resolved placement, exactly as a collector does. */
export const chromeLabel: fc.Arbitrary<FlatChromeLabel> = fc
  .record({
    placement: resolvedPlacement,
    fontSize: fc.double({
      min: 1,
      max: 64,
      noNaN: true,
      noDefaultInfinity: true,
    }),
    color: packedColor,
    text: labelText,
  })
  .map(({ placement, fontSize, color, text }) => ({
    anchorX: placement.anchor.x,
    anchorY: placement.anchor.y,
    tangentX: placement.tangent.x,
    tangentY: placement.tangent.y,
    normalX: placement.normal.x,
    normalY: placement.normal.y,
    gapPx: placement.gapPx,
    fontSize,
    color,
    align: placement.align,
    text,
  }));

const chromeBox: fc.Arbitrary<FlatChromeBox> = fc.record({
  x: coordinate,
  y: coordinate,
  w: extent,
  h: extent,
  rotation: radians,
  skew: radians,
});

const focusDim: fc.Arbitrary<FlatFocusDim> = fc.record({
  x: coordinate,
  y: coordinate,
  w: extent,
  h: extent,
  rotation: radians,
  skew: radians,
  alpha: fc.double({ min: 0, max: 1, noNaN: true }),
});

const selection: fc.Arbitrary<FlatChromeSelection> = fc.record({
  bbox: chromeBox,
  usesComponentAccent: fc.boolean(),
  isPrimary: fc.boolean(),
  showHandles: fc.boolean(),
  isDropTarget: fc.boolean(),
  handleMask: fc.integer({ min: 0, max: 0xff }),
});

const snapLine: fc.Arbitrary<FlatChromeSnapLine> = fc.record({
  axis: fc.constantFrom<0 | 1>(0, 1),
  value: coordinate,
  from: coordinate,
  to: coordinate,
  contacts: fc.array(fc.record({ x: coordinate, y: coordinate }), {
    maxLength: 4,
  }),
});

const rect: fc.Arbitrary<FlatChromeRect> = fc.record({
  x: coordinate,
  y: coordinate,
  w: extent,
  h: extent,
});

const contourVertex: fc.Arbitrary<FlatChromeContourVertex> = fc.record({
  ax: coordinate,
  ay: coordinate,
  inX: coordinate,
  inY: coordinate,
  outX: coordinate,
  outY: coordinate,
  hasIn: fc.boolean(),
  hasOut: fc.boolean(),
  startsSubPath: fc.boolean(),
});

const cursor: fc.Arbitrary<FlatChromeCursor> = fc.record({
  x: coordinate,
  y: coordinate,
  color: packedColor,
  name: labelText,
});

const cornerHandles: fc.Arbitrary<FlatCornerHandles> = fc.record({
  x: coordinate,
  y: coordinate,
  w: extent,
  h: extent,
  rotation: radians,
  skew: radians,
  radii: fc.tuple(extent, extent, extent, extent),
});

const pathVertex: fc.Arbitrary<FlatPathVertex> = fc.record({
  ax: coordinate,
  ay: coordinate,
  inX: coordinate,
  inY: coordinate,
  outX: coordinate,
  outY: coordinate,
  hasIn: fc.boolean(),
  hasOut: fc.boolean(),
});

const measureLine: fc.Arbitrary<FlatMeasureLine> = fc.record({
  x1: coordinate,
  y1: coordinate,
  x2: coordinate,
  y2: coordinate,
  startTick: fc.boolean(),
  endTick: fc.boolean(),
  equalMark: fc.boolean(),
});

const remoteSelection: fc.Arbitrary<FlatRemoteSelection> = fc.record({
  x: coordinate,
  y: coordinate,
  w: extent,
  h: extent,
  rotation: radians,
  color: packedColor,
});

const penGuide: fc.Arbitrary<FlatPenGuide> = fc.record({
  x1: coordinate,
  y1: coordinate,
  x2: coordinate,
  y2: coordinate,
  isRubberBand: fc.boolean(),
  isHint: fc.boolean(),
  isConnect: fc.boolean(),
});

const layoutGrid: fc.Arbitrary<FlatLayoutGrid> = fc.record({
  x: coordinate,
  y: coordinate,
  w: extent,
  h: extent,
  color: packedColor,
});

const markPoint = fc.record({
  x: fc.integer({ min: -1000, max: 1000 }),
  y: fc.integer({ min: -1000, max: 1000 }),
});

const few = <T>(item: fc.Arbitrary<T>): fc.Arbitrary<T[]> =>
  fc.array(item, { maxLength: 3 });

/**
 * A whole frame of chrome whose labels are the subject.
 *
 * Every OTHER record group is generated too, and non-empty often enough to
 * matter, because the label records do not sit at a fixed offset: they come
 * after the selections, the snap lines, an optional marquee, an optional focus
 * dim and the hover
 * contour, and their text sits in a blob that starts after every remaining
 * group. A reader that guessed one offset would pass on an empty frame and fail
 * on a real one.
 */
export const chromeStateWithLabels: fc.Arbitrary<FlatChromeState> = fc.record({
  selection: few(selection),
  snapLines: few(snapLine),
  marquee: fc.option(rect, { nil: null }),
  focusDim: fc.option(focusDim, { nil: null }),
  hover: fc.option(
    fc.record({
      contour: few(contourVertex),
      usesComponentAccent: fc.boolean(),
    }),
    { nil: null },
  ),
  labels: fc.array(chromeLabel, { minLength: 1, maxLength: 4 }),
  cursors: few(cursor),
  cornerHandles: few(cornerHandles),
  pathVertices: few(pathVertex),
  measureLines: few(measureLine),
  remoteSelections: few(remoteSelection),
  penGuides: few(penGuide),
  layoutGrids: few(layoutGrid),
  autoLayoutMarks: few(
    fc.record({
      kind: fc.constantFrom(
        'content-dash' as const,
        'gap-band' as const,
        'gap-handle' as const,
        'padding-handle' as const,
        'insertion-slot' as const,
      ),
      points: fc.tuple(markPoint, markPoint, markPoint, markPoint),
      color: packedColor,
      state: fc.constantFrom('quiet' as const, 'emphasized' as const),
    }),
  ),
  componentSetOutlines: few(rect),
  selectionColor: packedColor,
  componentSelectionColor: packedColor,
  theme: fc.constantFrom<'light' | 'dark'>('light', 'dark'),
});

/**
 * A size whose fractional part never lands on the .5 rounding boundary.
 *
 * The size badge reports `Math.round`ed dimensions, and a value sitting exactly
 * on a boundary would make the expected string depend on whether the box
 * survived the scope measurement to the last bit — a different claim from the
 * one being made here.
 */
export const roundableExtent: fc.Arbitrary<number> = fc
  .tuple(
    fc.integer({ min: 1, max: 4000 }),
    fc.constantFrom(0, 0.125, 0.25, 0.3, 0.7, 0.75, 0.875),
  )
  .map(([whole, fraction]) => whole + fraction);
