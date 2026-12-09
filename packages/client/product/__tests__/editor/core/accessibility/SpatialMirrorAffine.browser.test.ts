import type { AccessibleSceneNode } from '@repo/engine/accessibility';
import { transformAffine } from '@repo/engine/geometry';
import { afterEach, expect, it } from 'vitest';
import { SpatialMirrorDom } from '@/features/editor/core/accessibility/SpatialMirrorDom';
import { expectAffineEqual, MIRROR_AFFINE_CASES } from './_mirrorAffine';

/**
 * Real-browser proof that the mirror's CSS transform list MEANS what the jsdom
 * spec reads it to mean.
 *
 * `SpatialMirrorDom.dom.test.tsx` checks the same corpus by evaluating the CSS
 * grammar itself, because jsdom has no CSS engine. That evaluator is our own
 * reading of the spec, and a wrong reading would agree with a wrong
 * implementation — the two would be the same mistake twice. Here Chromium does
 * the resolving instead: the transform list goes in, `getComputedStyle`'s matrix
 * comes out, and it is compared against `transformAffine` for the same node.
 * Agreement across both specs is only possible if the CSS is genuinely right.
 *
 * Separate from `CanvasAccessibilityCorpus.browser.test.ts`, which asks a
 * different question (role+name reachability and AABB projection, which is lossy
 * about shear) of a different, curated corpus.
 */

/**
 * Absolute tolerances on a matrix component, in the units of that component.
 *
 * Chromium serializes a computed `transform` as decimal text, so the numbers
 * arrive already rounded — and rounded to DIGITS, which bounds a dimensionless
 * basis cell far more tightly than a translation in the hundreds. The
 * translation bound is a thousandth of a CSS pixel; the basis bound is a
 * ten-thousandth of a unit axis.
 *
 * Both stay far tighter than any real disagreement, all of which move a
 * component by O(1) — a Y axis built as `(tan k, 1)` rather than the unit
 * `(sin k, cos k)` is 15% too long at 30° of shear.
 */
const MATRIX_TOLERANCE = { basis: 1e-4, translation: 1e-3 };

const template = {
  id: 'affine-rect',
  parentId: null,
  name: 'Affine rectangle',
  role: 'img',
  hidden: false,
  disabled: false,
  selected: false,
  editing: false,
  textEditable: false,
  clipsChildren: false,
  localTransform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
} as const satisfies AccessibleSceneNode;

let host: HTMLElement | undefined;
let mirror: SpatialMirrorDom | undefined;

afterEach(() => {
  mirror?.destroy();
  host?.remove();
  mirror = undefined;
  host = undefined;
});

it.each(MIRROR_AFFINE_CASES)(
  'Chromium resolves the mirrored $name to the canonical affine',
  ({ transform }) => {
    host = document.createElement('div');
    Object.assign(host.style, {
      position: 'relative',
      width: '800px',
      height: '600px',
    });
    document.body.append(host);

    mirror = new SpatialMirrorDom(host);
    mirror.setViewport({ x: 0, y: 0, scale: 1 });
    mirror.upsert({ ...template, localTransform: transform });

    const element = mirror.getElement(template.id);
    expect(element).toBeDefined();
    const computed = getComputedStyle(element!);

    // Pinned because the comparison below assumes it: at `0 0` the resolved
    // matrix IS the local matrix, with no origin translate pair to undo.
    expect(computed.transformOrigin).toBe('0px 0px');

    const resolved = new DOMMatrixReadOnly(computed.transform);
    expect(resolved.is2D, 'the mirror stays a 2D transform').toBe(true);

    expectAffineEqual(
      {
        a: resolved.a,
        b: resolved.b,
        c: resolved.c,
        d: resolved.d,
        tx: resolved.e,
        ty: resolved.f,
      },
      transformAffine(transform),
      MATRIX_TOLERANCE,
      'Chromium-resolved transform',
    );
  },
);
