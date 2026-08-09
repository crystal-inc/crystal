import {
  affineBoxTransform,
  boundsFromPoints,
  concatAffine,
  getRotatedCornersWorld,
  invertAffine,
  isFiniteAffine,
  isFiniteAffineBox,
  mapAffinePoint,
  rotationAffine,
  type Affine2D,
  type AffineBox,
} from '@repo/engine/geometry';
import type { Scope, ScopeSelectionBox } from '@repo/engine/selection';
import type { SelectionScopeBox } from '../rendering/helpers/selectionScopeBoxes';

/**
 * Re-express the exact world box that chrome published in its scope parent's
 * space. This is the sole world-to-parent conversion for a resize frame.
 */
export function selectionBoxPlacement(
  entry: SelectionScopeBox,
): { readonly scope: Scope; readonly box: ScopeSelectionBox } | null {
  if (
    !isFiniteAffineBox(entry.box) ||
    !isFiniteAffine(entry.scope.parentWorld)
  ) {
    return null;
  }
  const policyBox = resizePolicyBox(entry.box);
  if (!isFiniteAffineBox(policyBox)) return null;

  let boxToParent: Affine2D;
  try {
    boxToParent = concatAffine(
      invertAffine(entry.scope.parentWorld),
      affineBoxTransform(policyBox),
    );
  } catch {
    return null;
  }
  if (!isFiniteAffine(boxToParent)) return null;

  return {
    scope: entry.scope,
    box: {
      width: policyBox.width,
      height: policyBox.height,
      boxToParent,
    },
  };
}

/**
 * Resize historically used a rotation-only frame for a lone sheared element.
 * Preserve that characterized policy by bounding the published parallelogram's
 * corners in its rotation-only frame; all unsheared boxes remain untouched.
 */
function resizePolicyBox(box: AffineBox): AffineBox {
  if (box.skew === 0) return box;
  const toAxis = rotationAffine(-box.rotation);
  const fromAxis = rotationAffine(box.rotation);
  const axisBounds = boundsFromPoints(
    getRotatedCornersWorld(
      box.x, box.y, box.width, box.height, box.rotation, box.skew,
    ).map((corner) => mapAffinePoint(toAxis, corner)),
  );
  const centre = mapAffinePoint(fromAxis, {
    x: axisBounds.x + axisBounds.width / 2,
    y: axisBounds.y + axisBounds.height / 2,
  });
  return {
    x: centre.x - axisBounds.width / 2,
    y: centre.y - axisBounds.height / 2,
    width: axisBounds.width,
    height: axisBounds.height,
    rotation: box.rotation,
    skew: 0,
  };
}
