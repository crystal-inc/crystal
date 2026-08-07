import type { AccessibleSceneNode } from '@repo/engine/accessibility';
import { transformAffine } from '@repo/engine/geometry';
import { afterEach, expect, it } from 'vitest';
import { SpatialMirrorDom } from '@/features/editor/core/accessibility/SpatialMirrorDom';
import { aboutOrigin, centerOrigin, expectAffineEqual, MIRROR_AFFINE_CASES } from './_mirrorAffine';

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
 * Absolute tolerance on a matrix component, in the units of that component.
 *
 * Chromium serializes a computed `transform` as decimal text, so the numbers
 * arrive already rounded; folding the origin then multiplies the linear part by
 * up to half the box size. Far tighter than any real disagreement, all of which
 * move a component by O(1) — a dropped `scaleY(cos skew)` alone stretches the Y
 * column by 15% at 30° of shear.
 */
const MATRIX_TOLERANCE = 1e-4;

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
    Object.assign(host.style, { position: 'relative', width: '800px', height: '600px' });
    document.body.append(host);

    mirror = new SpatialMirrorDom(host);
    mirror.setViewport({ x: 0, y: 0, scale: 1 });
    mirror.upsert({ ...template, localTransform: transform });

    const element = mirror.getElement(template.id);
    expect(element).toBeDefined();
    const computed = getComputedStyle(element!);
    const origin = centerOrigin(element!);

    // The origin the browser actually resolved `center center` to — pinned here
    // because the whole comparison below is conjugated by it.
    expect(computed.transformOrigin).toBe(`${origin.x}px ${origin.y}px`);

    const resolved = new DOMMatrixReadOnly(computed.transform);
    expect(resolved.is2D, 'the mirror stays a 2D transform').toBe(true);

    expectAffineEqual(
      aboutOrigin(
        { a: resolved.a, b: resolved.b, c: resolved.c, d: resolved.d, tx: resolved.e, ty: resolved.f },
        origin,
      ),
      transformAffine(transform),
      MATRIX_TOLERANCE,
      'Chromium-resolved transform',
    );
  },
);
