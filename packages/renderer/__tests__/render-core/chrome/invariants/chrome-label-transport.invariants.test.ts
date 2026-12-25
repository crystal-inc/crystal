/**
 * The chrome label TRANSPORT boundary, stated as properties.
 *
 * A label record used to be a world box plus a rotation, and the Rust renderer
 * re-derived which corner to draw at. It is now a RESOLVED PLACEMENT: TypeScript
 * runs the edge contest once and the wire carries the answer; a world anchor on
 * the label's own edge, the readable unit tangent, the outward unit normal, and
 * the clearance in CSS px. Render-core projects the anchor with the live
 * viewport, keeps the directions, applies the gap in screen pixels, and paints.
 *
 * Three things have to be true for that to be worth anything, and this file is
 * those three:
 *
 *   1. the wire loses nothing but f32 precision, whatever the label says and
 *      wherever its record sits among the other groups;
 *   2. the placement that comes back off the wire builds the SAME screen quad as
 *      the one that went on, so the rectangle render-core paints is the
 *      rectangle TypeScript hit-tests and collides against, which is the whole
 *      reason the record was redesigned;
 *   3. the size badge reports the box's own size, not the box the turn happens
 *      to project onto the screen.
 *
 * These assert INVARIANTS, not a second copy of the production formula: nothing
 * here recomputes the edge-selection contest. The named cases and exact
 * boundaries live in the sibling `encodeChrome.test.ts`,
 * `collectSelectionChrome.test.ts` and
 * `rendering/helpers/invariants/box-label-placement.invariants.test.ts`; a case
 * that fails here should be reduced to one of those before it is called fixed.
 */
import { fc, it } from '@fast-check/vitest';
import { describe, expect } from 'vitest';
import {
  getRotatedCornersWorld,
  WorldTransformCache,
  type ViewportState,
} from '@repo/engine/geometry';
import {
  boxLabelBounds,
  projectBoxLabelPlacement,
  type BoxLabelPlacement,
  type LabelContentSize,
  type ScreenBoxLabelPlacement,
} from '../../../../src/rendering/helpers/boxLabelPlacement';
import {
  measureChrome,
  serializeChrome,
  type FlatChromeLabel,
  type FlatChromeState,
} from '../../../../src/render-core/chrome/encodeChrome';
import { collectSelectionChrome } from '../../../../src/render-core/chrome/collectSelectionChrome';
import {
  readChromeLabels,
  readAutoLayoutMarks,
  type DecodedChromeLabel,
} from './_chromeWireReader';
import {
  chromeLabel,
  chromeStateWithLabels,
  labelContentSize,
  labelText,
  packedColor,
  resolvedPlacement,
  rotationDegrees,
  roundableExtent,
  skewDegrees,
  viewportState,
} from './_arbitraries';
import {
  makeGraph,
  makeNode,
  noPresence,
  type SceneBox,
} from './_selectionScene';

/**
 * The wire is f32, so a transported value arrives as EXACTLY `Math.fround` of
 * what went in. That is the tolerance: a stated rounding, not an epsilon
 * somebody picked because the numbers looked close enough.
 */
const f32 = Math.fround;

/** How far that rounding moved one field. */
const f32Error = (value: number): number => Math.abs(f32(value) - value);

/**
 * How far the wire's f32 rounding can move a painted corner, in screen pixels.
 *
 * A corner is a linear combination of the transported fields:
 *
 *     corner = anchor · scale + pan + tangent · x + down · y
 *
 * with `|x| ≤ content.width` and `|y| ≤ gapPx + content.height`, so the error
 * is each field's own rounding times the coefficient it carries. The NORMAL
 * contributes nothing: it enters only through `down · normal`, which is exactly
 * ±1 for a perpendicular unit pair and cannot change sign under a rounding of
 * order 1e-7. The last term is float64's own remaining ulps; both quads are
 * built by the same sequence of operations, so nothing else is left over.
 *
 * That last term carries a deliberate MARGIN, and the `+ 1` gives it a floor.
 * A bound derived to be exactly tight is itself computed in float64, so it
 * fails whenever it and the difference it bounds round apart in their last bit,
 * which is how this property behaved when first written: red on roughly one
 * run in three, always by a single ulp, and always on a degenerate content size
 * where every other term had collapsed to zero. The margin is generous in ulps
 * and still absurd in pixels: under a ten-trillionth of one at any coordinate
 * this suite generates. A real divergence (a dropped field, a flipped sign, a
 * gap applied twice) is orders of magnitude larger than anything it hides.
 */
function f32QuadSlack(
  placement: BoxLabelPlacement,
  content: LabelContentSize,
  viewport: ViewportState,
): number {
  const along = content.width;
  const across = placement.gapPx + content.height;
  const magnitude =
    Math.abs(placement.anchor.x * viewport.scale + viewport.x) +
    Math.abs(placement.anchor.y * viewport.scale + viewport.y) +
    along +
    across;
  return (
    (f32Error(placement.anchor.x) + f32Error(placement.anchor.y)) *
      viewport.scale +
    (f32Error(placement.tangent.x) + f32Error(placement.tangent.y)) *
      (along + across) +
    f32Error(placement.gapPx) +
    Number.EPSILON * 256 * (magnitude + 1)
  );
}

function labelFromPlacement(
  placement: BoxLabelPlacement,
  presentation: Pick<FlatChromeLabel, 'fontSize' | 'color' | 'text'>,
): FlatChromeLabel {
  return {
    anchorX: placement.anchor.x,
    anchorY: placement.anchor.y,
    tangentX: placement.tangent.x,
    tangentY: placement.tangent.y,
    normalX: placement.normal.x,
    normalY: placement.normal.y,
    gapPx: placement.gapPx,
    align: placement.align,
    ...presentation,
  };
}

/** A frame carrying one label and nothing else: the isolated transport case. */
function oneLabelState(label: FlatChromeLabel): FlatChromeState {
  return {
    selection: [],
    snapLines: [],
    marquee: null,
    hover: null,
    labels: [label],
    cursors: [],
    cornerHandles: [],
    pathVertices: [],
    measureLines: [],
    remoteSelections: [],
    penGuides: [],
    layoutGrids: [],
    autoLayoutMarks: [],
    componentSetOutlines: [],
    selectionColor: 0x3b82f6ff,
    componentSelectionColor: 0x8b5cf6ff,
    theme: 'light',
  };
}

/** What render-core does with a decoded record: project the anchor, keep the rest. */
function projectDecodedLabel(
  label: DecodedChromeLabel,
  viewport: ViewportState,
): ScreenBoxLabelPlacement {
  return {
    anchor: {
      x: label.anchorX * viewport.scale + viewport.x,
      y: label.anchorY * viewport.scale + viewport.y,
    },
    tangent: { x: label.tangentX, y: label.tangentY },
    normal: { x: label.normalX, y: label.normalY },
    angleRad: Math.atan2(label.tangentY, label.tangentX),
    align: label.align,
    gapPx: label.gapPx,
    // The quad depends on neither of the last two: `boxLabelBounds` reads only
    // the anchor, the directions, the gap and the alignment. The edge budget is
    // the ellipsis measurement, and it is not on this wire.
    edgeLengthPx: 0,
  };
}

/** The one size badge `collectSelectionChrome` emits for a lone selected node. */
function badgeFor(box: SceneBox): FlatChromeLabel {
  const graph = makeGraph({ a: makeNode('a', box) });
  const { sizeBadges } = collectSelectionChrome({
    viewportScale: 1,
    selectionColor: 0x1336c4ff,
    selectedIds: new Set(['a']),
    dropTargetFrameId: null,
    graph,
    presence: noPresence,
    worldTransformCache: new WorldTransformCache(),
  });
  expect(sizeBadges).toHaveLength(1);
  return sizeBadges[0]!;
}

/** The axis-aligned box a turn projects the shape onto: what the badge is NOT. */
function rotatedWorldAabb(box: SceneBox): { width: number; height: number } {
  const corners = getRotatedCornersWorld(
    box.x,
    box.y,
    box.width,
    box.height,
    box.rotation,
    box.skew,
  );
  const xs = corners.map((p) => p.x);
  const ys = corners.map((p) => p.y);
  return {
    width: Math.max(...xs) - Math.min(...xs),
    height: Math.max(...ys) - Math.min(...ys),
  };
}

describe('chrome label transport invariants', () => {
  it.prop([chromeStateWithLabels])(
    'preserves Auto Layout marks among arbitrary record groups and labels',
    (state) => {
      expect(readAutoLayoutMarks(serializeChrome(state))).toEqual(
        state.autoLayoutMarks,
      );
    },
  );
  it.prop([chromeStateWithLabels])(
    'carries every placement and presentation field through the wire, and the text exactly',
    (state) => {
      const bytes = serializeChrome(state);
      const { labels, endOffset } = readChromeLabels(bytes);

      // A reader that agrees with the writer about the layout agrees about the
      // buffer's end: every record group and every blob slice accounted for.
      expect(bytes.length).toBe(measureChrome(state));
      expect(endOffset).toBe(bytes.length);
      expect(labels).toHaveLength(state.labels.length);

      for (const [index, sent] of state.labels.entries()) {
        const got = labels[index]!;

        // Placement: f32 is the only thing the wire costs.
        expect(got.anchorX).toBe(f32(sent.anchorX));
        expect(got.anchorY).toBe(f32(sent.anchorY));
        expect(got.tangentX).toBe(f32(sent.tangentX));
        expect(got.tangentY).toBe(f32(sent.tangentY));
        expect(got.normalX).toBe(f32(sent.normalX));
        expect(got.normalY).toBe(f32(sent.normalY));
        expect(got.gapPx).toBe(f32(sent.gapPx));
        expect(got.fontSize).toBe(f32(sent.fontSize));

        // Presentation: the alignment and a packed color are exact.
        expect(got.color).toBe(sent.color >>> 0);
        expect(got.align).toBe(sent.align);

        // Text is not a float and is never approximated: multi-byte and empty
        // alike, sliced out of the one trailing blob by its own byte length.
        expect(got.text).toBe(sent.text);
      }
    },
  );

  it.prop([fc.array(chromeLabel, { minLength: 1, maxLength: 4 })])(
    'keeps labels in record order, so a text can never land on the wrong label',
    (sentLabels) => {
      const state = { ...oneLabelState(sentLabels[0]!), labels: sentLabels };
      const { labels } = readChromeLabels(serializeChrome(state));

      expect(labels.map((label) => label.text)).toEqual(
        sentLabels.map((label) => label.text),
      );
      expect(labels.map((label) => label.anchorX)).toEqual(
        sentLabels.map((label) => f32(label.anchorX)),
      );
    },
  );

  it.prop([
    resolvedPlacement,
    viewportState,
    labelContentSize,
    packedColor,
    labelText,
    fc.double({ min: 1, max: 64, noNaN: true, noDefaultInfinity: true }),
  ])(
    'paints the quad TypeScript laid out: the transported placement builds the same screen rectangle',
    (placement, viewport, content, color, text, fontSize) => {
      const label = labelFromPlacement(placement, { fontSize, color, text });
      const decoded = readChromeLabels(serializeChrome(oneLabelState(label)))
        .labels[0]!;

      // What render-core will paint, from the record it receives...
      const painted = boxLabelBounds(
        projectDecodedLabel(decoded, viewport),
        content,
      );
      // ...against what TypeScript hit-tests and collides against, from the
      // placement it laid out. The whole point of the record redesign is that
      // these are one rectangle rather than two derivations that agree by luck.
      const laidOut = boxLabelBounds(
        projectBoxLabelPlacement(placement, viewport),
        content,
      );

      const slack = f32QuadSlack(placement, content, viewport);
      for (let corner = 0; corner < 4; corner++) {
        expect(
          Math.abs(painted.quad[corner]!.x - laidOut.quad[corner]!.x),
        ).toBeLessThanOrEqual(slack);
        expect(
          Math.abs(painted.quad[corner]!.y - laidOut.quad[corner]!.y),
        ).toBeLessThanOrEqual(slack);
      }
      // The collision broad phase moves no further than the quad it bounds.
      expect(Math.abs(painted.aabb.x - laidOut.aabb.x)).toBeLessThanOrEqual(
        slack,
      );
      expect(Math.abs(painted.aabb.y - laidOut.aabb.y)).toBeLessThanOrEqual(
        slack,
      );
      expect(
        Math.abs(painted.aabb.width - laidOut.aabb.width),
      ).toBeLessThanOrEqual(2 * slack);
      expect(
        Math.abs(painted.aabb.height - laidOut.aabb.height),
      ).toBeLessThanOrEqual(2 * slack);
    },
  );

  it.prop([
    fc.double({ min: -2000, max: 2000, noNaN: true, noDefaultInfinity: true }),
    fc.double({ min: -2000, max: 2000, noNaN: true, noDefaultInfinity: true }),
    roundableExtent,
    roundableExtent,
    rotationDegrees,
    rotationDegrees,
    skewDegrees,
    skewDegrees,
  ])(
    'reports the box’s own rounded size, width first, however the box is turned',
    (x, y, width, height, rotationA, rotationB, skewA, skewB) => {
      const first = badgeFor({
        x,
        y,
        width,
        height,
        rotation: rotationA,
        skew: skewA,
      });
      const second = badgeFor({
        x,
        y,
        width,
        height,
        rotation: rotationB,
        skew: skewB,
      });

      expect(first.text).toBe(`${Math.round(width)} × ${Math.round(height)}`);
      expect(second.text).toBe(first.text);
    },
  );

  it.prop([
    // width = 2·half, height = half, turned well off the axes: in this range the
    // rotated box provably rounds to a DIFFERENT pair of numbers than the box
    // itself, at every zoom the viewport can reach. (`aabbW = w` needs
    // `tan(r/2) = h/w = ½`, i.e. r ≈ 53.13°, and `aabbH = h` needs
    // `tan(r/2) = 2`, i.e. r ≈ 126.87°, never both, and the two scales that
    // would rescue each dimension separately are more than 0.3 apart while the
    // rounding only forgives ~0.006.)
    fc.integer({ min: 50, max: 200 }),
    fc.double({ min: 25, max: 65, noNaN: true, noDefaultInfinity: true }),
    viewportState,
  ])(
    'never reports the rotated bounding box: neither in world units nor at any zoom',
    (half, rotation, viewport) => {
      const box: SceneBox = {
        x: 0,
        y: 0,
        width: half * 2,
        height: half,
        rotation,
        skew: 0,
      };
      const badge = badgeFor(box);
      const aabb = rotatedWorldAabb(box);

      expect(badge.text).toBe(`${half * 2} × ${half}`);
      // `collectSelectionChrome` takes no viewport at all. These are the two
      // numbers a screen-space reading would have produced, named here so the
      // regression they describe has something to fail against.
      expect(badge.text).not.toBe(
        `${Math.round(aabb.width)} × ${Math.round(aabb.height)}`,
      );
      expect(badge.text).not.toBe(
        `${Math.round(aabb.width * viewport.scale)} × ${Math.round(
          aabb.height * viewport.scale,
        )}`,
      );
    },
  );
});
