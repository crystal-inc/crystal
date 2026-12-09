import {
  concatAffine,
  invertAffine,
  mapAffineVector,
  IDENTITY_AFFINE,
  type Affine2D,
  type HandlePosition,
  type Point,
} from '@repo/engine/geometry';
import {
  applySelectionTransform,
  resizeScope,
  snapResizeCorrection,
  type Scope,
} from '@repo/engine/selection';
import {
  getFreeEdges,
  type SnapLine,
  type SnapTarget,
} from '@repo/engine/snapping';
import type { TransformComponent } from '@repo/engine/nodes';
import type { SelectionScopeBox } from '../../rendering/helpers/selectionScopeBoxes';
import { selectionBoxPlacement } from '../selectionBoxPlacement';

/** What snapping needs from the scene, or `null` while the gesture is not
 *  snapping at all — the Control bypass, or a scale. */
export interface ResizeSnapInput {
  readonly targets: SnapTarget[];
  /** Snap radius, already converted from screen pixels to world units. */
  readonly threshold: number;
}

/**
 * Resize the one published world selection box, re-expressing its matrix in
 * each parent scope before applying patches. Every scope uses the same world
 * anchor and factors; parent-local coordinates remain intact. Shift couples
 * axes, Alt uses the box centre, and scale carries subtrees selected at start.
 * Snapping remains an input correction composed onto these same placements.
 */
export function resizeSelectionScopes(
  scopeBoxes: readonly SelectionScopeBox[],
  handle: HandlePosition,
  delta: Point,
  modifiers: { shift: boolean; alt: boolean; scale: boolean },
  snap: ResizeSnapInput | null,
): {
  readonly updates: Map<string, Partial<TransformComponent>>;
  readonly guides: SnapLine[];
} {
  // TODO(S4): this mapping reproduces today's behaviour. The audit probe for
  // Shift / Alt on a multi-element selection has not confirmed it yet — when it
  // lands, THESE TWO LINES change, not the geometry.
  const anchor = modifiers.alt ? 'center' : 'opposite';
  const coupling = modifiers.shift || modifiers.scale ? 'uniform' : 'free';

  // Each placement keeps its scope's own bridge out to world space, taken ONCE
  // where it is derived: the drag arrives in world space and has to come in, and
  // the snap correction is measured out there and has to come back. Carrying it
  // on the placement rather than in a second array beside it is what keeps those
  // two uses provably about the same scope.
  const placements = scopeBoxes.flatMap((entry) => {
    const placement = selectionBoxPlacement(entry);
    if (!placement) return [];
    const { scope, box } = placement;
    const toParent = invertAffine(scope.parentWorld);
    return [
      {
        scope,
        toParent,
        matrix: resizeScope({
          handle,
          delta: mapAffineVector(toParent, delta),
          anchor,
          coupling,
          box,
        }),
      },
    ];
  });

  const { correction, guides } = snap
    ? snapResizeCorrection(
        placements,
        getFreeEdges(handle, modifiers.alt),
        snap.targets,
        snap.threshold,
        coupling,
      )
    : { correction: IDENTITY_AFFINE, guides: [] as SnapLine[] };

  const updates = applySelectionTransform(
    // The correction rides on the LEFT — it acts on where the gesture already
    // put the selection — and is carried into the scope's own space on the way,
    // because that is the space every matrix in this module speaks. With no
    // snap in range the correction is the identity and this reproduces `matrix`
    // cell for cell.
    placements.map(({ scope, toParent, matrix }) => ({
      scope,
      matrix: concatAffine(inScopeSpace(correction, scope, toParent), matrix),
    })),
  );
  return { updates, guides };
}

/** A world-space matrix, re-expressed in one scope's parent space. */
function inScopeSpace(
  matrix: Affine2D,
  scope: Scope,
  toParent: Affine2D,
): Affine2D {
  return concatAffine(toParent, concatAffine(matrix, scope.parentWorld));
}
