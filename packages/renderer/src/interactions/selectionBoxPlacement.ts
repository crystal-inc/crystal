import {
  affineBoxTransform,
  boundsFromPoints,
  concatAffine,
  getRotatedCornersWorld,
  invertAffine,
  isFiniteAffine,
  isFiniteAffineBox,
  isFinitePoint,
  mapAffinePoint,
  rotationAffine,
  type Affine2D,
  type AffineBox,
} from '@repo/engine/geometry';
import type { Scope, ScopeSelectionBox } from '@repo/engine/selection';
import type { SelectionScopeBox } from '../rendering/helpers/selectionScopeBoxes';

type SelectionBoxPlacement = {
  readonly scope: Scope;
  readonly box: ScopeSelectionBox;
};

/** Re-express the exact box published by selection chrome in its scope parent. */
export function publishedSelectionBoxPlacement(
  entry: SelectionScopeBox,
): SelectionBoxPlacement | null {
  if (
    !isFiniteAffineBox(entry.box) ||
    !isFiniteAffine(entry.scope.parentWorld)
  ) {
    return null;
  }
  return placeBox(entry.scope, entry.box);
}

/**
 * Re-express the characterized resize-policy placement in its scope parent's
 * space. This may differ from selection chrome's published box because
 * `resizePolicyBox` preserves the historical rotation-only sheared-element
 * frame.
 */
export function selectionBoxPlacement(
  entry: SelectionScopeBox,
): SelectionBoxPlacement | null {
  if (
    !isFiniteAffineBox(entry.box) ||
    !isFiniteAffine(entry.scope.parentWorld)
  ) {
    return null;
  }
  const policyBox = resizePolicyBox(entry.box);
  if (!policyBox || !isFiniteAffineBox(policyBox)) return null;

  return placeBox(entry.scope, policyBox);
}

function placeBox(scope: Scope, box: AffineBox): SelectionBoxPlacement | null {
  let boxToParent: Affine2D;
  try {
    boxToParent = concatAffine(
      invertAffine(scope.parentWorld),
      affineBoxTransform(box),
    );
  } catch {
    return null;
  }
  if (!isFiniteAffine(boxToParent)) return null;

  return {
    scope,
    box: {
      width: box.width,
      height: box.height,
      boxToParent,
    },
  };
}

/**
 * Resize historically used a rotation-only frame for a lone sheared element.
 * Preserve that characterized policy by bounding the published parallelogram's
 * corners in its rotation-only frame; all unsheared boxes remain untouched.
 * Invalid raw or frame-mapped corners fail closed before bounds can collapse
 * them into an apparently valid zero box.
 */
function resizePolicyBox(box: AffineBox): AffineBox | null {
  if (box.skew === 0) return box;
  const toAxis = rotationAffine(-box.rotation);
  const fromAxis = rotationAffine(box.rotation);
  const corners = getRotatedCornersWorld(
    box.x,
    box.y,
    box.width,
    box.height,
    box.rotation,
    box.skew,
  );
  if (!corners.every(isFinitePoint)) return null;
  const axisPoints = corners.map((corner) => mapAffinePoint(toAxis, corner));
  if (!axisPoints.every(isFinitePoint)) return null;
  const axisBounds = boundsFromPoints(axisPoints);
  const centre = mapAffinePoint(fromAxis, {
    x: axisBounds.x + axisBounds.width / 2,
    y: axisBounds.y + axisBounds.height / 2,
  });
  if (!isFinitePoint(centre)) return null;
  return {
    x: centre.x - axisBounds.width / 2,
    y: centre.y - axisBounds.height / 2,
    width: axisBounds.width,
    height: axisBounds.height,
    rotation: box.rotation,
    skew: 0,
  };
}
