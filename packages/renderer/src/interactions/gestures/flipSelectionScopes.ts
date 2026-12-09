import {
  concatAffine,
  invertAffine,
  isFiniteAffine,
  scaleAffine,
  translateAffine,
  type FlipAxis,
} from '@repo/engine/geometry';
import type { TransformComponent } from '@repo/engine/nodes';
import {
  applySelectionTransform,
  type ScopePlacement,
} from '@repo/engine/selection';
import type { SelectionScopeBox } from '../../rendering/helpers/selectionScopeBoxes';
import { publishedSelectionBoxPlacement } from '../selectionBoxPlacement';

/** Reflect every selection scope in the exact box published by selection chrome. */
export function flipSelectionScopes(
  scopeBoxes: readonly SelectionScopeBox[],
  axis: FlipAxis,
): Map<string, Partial<TransformComponent>> | null {
  const placements: ScopePlacement[] = [];
  const expectedIds = new Set<string>();

  for (const entry of scopeBoxes) {
    if (entry.scope.members.length === 0) return null;
    for (const member of [...entry.scope.members, ...entry.scope.carried]) {
      if (expectedIds.has(member.id)) return null;
      expectedIds.add(member.id);
    }

    const placement = publishedSelectionBoxPlacement(entry);
    if (!placement) return null;
    const { box, scope } = placement;
    let boxToParentInverse;
    try {
      boxToParentInverse = invertAffine(box.boxToParent);
    } catch {
      return null;
    }
    const centre = { x: box.width / 2, y: box.height / 2 };
    const reflectLocal = concatAffine(
      translateAffine(centre.x, centre.y),
      concatAffine(
        axis === 'horizontal' ? scaleAffine(-1, 1) : scaleAffine(1, -1),
        translateAffine(-centre.x, -centre.y),
      ),
    );
    const matrix = concatAffine(
      box.boxToParent,
      concatAffine(reflectLocal, boxToParentInverse),
    );
    if (!isFiniteAffine(matrix)) return null;
    placements.push({ scope, matrix });
  }

  let updates: Map<string, Partial<TransformComponent>>;
  try {
    updates = applySelectionTransform(placements);
  } catch {
    return null;
  }
  if (
    updates.size !== expectedIds.size ||
    [...updates].some(
      ([id, patch]) => !expectedIds.has(id) || !isValidPatch(patch),
    )
  ) {
    return null;
  }
  return updates;
}

function isValidPatch(patch: Partial<TransformComponent>): boolean {
  const finiteFields = [
    patch.x,
    patch.y,
    patch.width,
    patch.height,
    patch.rotation,
  ];
  return (
    finiteFields.every(
      (value) => value === undefined || Number.isFinite(value),
    ) &&
    (patch.skew === undefined || Number.isFinite(patch.skew)) &&
    (patch.flipHorizontal === undefined ||
      typeof patch.flipHorizontal === 'boolean')
  );
}
