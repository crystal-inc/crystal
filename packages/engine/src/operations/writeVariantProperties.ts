import type { VariantAxis } from '../scene/componentIdentity';
import type { SceneGraphLike } from '../scene/SceneGraphLike';
import {
  axesOfVariantValues,
  type VariantValues,
} from '../scene/variantProperties';
import { jsonEqual } from '../utils/equality';

/**
 * Write a set's variant properties: the axes on the set and each variant's
 * values on the variant, together, so that the axes list every value a variant
 * has. Only what changes is written, so an edit someone else makes to another
 * variant meanwhile stays. Returns the axes as they are now.
 *
 * Atomicity is owned by the caller.
 */
export function writeVariantProperties(
  graph: SceneGraphLike,
  setId: string,
  axes: readonly VariantAxis[],
  valuesByVariantId: ReadonlyMap<string, VariantValues>,
): readonly VariantAxis[] {
  const set = graph.getNode(setId)?.components.componentSet;
  if (!set) throw new Error(`Node ${setId} is not a component set`);
  const next = axesOfVariantValues(
    axes,
    [...valuesByVariantId.values()],
    valuesByVariantId.get(set.defaultVariantId),
  );
  if (!jsonEqual(next, set.variantAxes))
    graph.updateComponent(setId, 'componentSet', { variantAxes: [...next] });
  for (const [variantId, coordinates] of valuesByVariantId) {
    const stored = graph.getNode(variantId)?.components.componentVariant;
    if (!jsonEqual(coordinates, stored?.coordinates))
      graph.updateComponent(variantId, 'componentVariant', { coordinates });
  }
  return next;
}
