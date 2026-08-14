import type { TransformComponent } from '../nodes/types';
import { applyScopeTransform } from './applyScopeTransform';
import type { ScopePlacement } from './types';

/**
 * Write a whole selection's placements out as one transform patch per node.
 *
 * THE JOIN BETWEEN "A GESTURE HAS DECIDED" AND "THE NODES HAVE MOVED". Every
 * selection gesture reduces to one matrix per scope; from there on it is the
 * same act for all of them — compose it onto each member, read the box back,
 * merge the results into the map the caller commits. A new gesture supplies its
 * matrices and nothing else, so group flip, a pinch and a handle drag cannot
 * assemble their patches three subtly different ways.
 *
 * IT KNOWS NOTHING ABOUT THE GESTURE. Handles, angles, modifiers, snapping and
 * anchors are all decided before a placement exists; this function reads
 * `scope` and `matrix` and nothing else. That is the whole reason it is one
 * function rather than a shared base class with hooks in it.
 *
 * IT TAKES PLACEMENTS RATHER THAN A `(scope) => matrix` CALLBACK, deliberately.
 * A correction stage already sits between deciding the matrices and applying
 * them: {@link snapResizeCorrection} has to measure the box EVERY scope's matrix
 * lands in before any of them is composed onto a member. A callback form would
 * build the matrices inside this function, where no stage can reach them, and
 * the one gesture that needs them would end up building them separately and
 * indexing back into a parallel array. As values, `ScopePlacement[]` is both
 * that stage's input and its output, so gesture → correction → apply speaks one
 * vocabulary the whole way down and the next correction (a snapped MOVE, a
 * constraint, a collaborative merge) is another function of the same shape.
 *
 * ONE PATCH PER NODE, because one node belongs to exactly one scope —
 * `resolveScopes` groups by shared parent and `carrySubtrees` skips anything
 * already selected. Ids therefore never collide across placements, and merging
 * is a union rather than a precedence rule.
 *
 * WHICH FIELDS A PATCH CARRIES IS THE GESTURE'S BUSINESS, not this function's.
 * `applyScopeTransform` emits the full box because a resize can move every field
 * of it; a rigid rotation trims its patches afterwards, because re-emitting a
 * size that changed by 1e-14 would rescale a polyline's points.
 */
export function applySelectionTransform(
  placements: readonly ScopePlacement[],
): Map<string, Partial<TransformComponent>> {
  const patches = new Map<string, Partial<TransformComponent>>();
  for (const { scope, matrix } of placements) {
    for (const [id, patch] of applyScopeTransform(scope, matrix)) {
      patches.set(id, patch);
    }
  }
  return patches;
}
