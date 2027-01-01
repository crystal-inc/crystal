import type { BaseNode } from '../nodes/types';
import { isVariantAxis } from '../scene/componentIdentity';
import type { SceneGraphLike } from '../scene/SceneGraphLike';
import { readVariantProperties } from '../scene/variantProperties';
import { writeVariantProperties } from './writeVariantProperties';

/**
 * Keep a component set that loses variants whole: one of the variants that stay
 * is its default, and its properties list the values those have. Properties that
 * are not well formed are left as they are. Returns whether the set has another
 * default now, which changes what a slot swapped to it shows. A set none of
 * whose variants stay is left as it is.
 *
 * Atomicity is owned by the caller.
 */
export function repairComponentSet(
  graph: SceneGraphLike,
  setId: string,
  staying: readonly BaseNode[],
): boolean {
  const set = graph.getNode(setId)?.components.componentSet;
  if (!set) throw new Error(`Node ${setId} is not a component set`);
  const { defaultVariantId, variantAxes } = set;
  const defaultVariant =
    staying.find(({ id }) => id === defaultVariantId) ?? staying[0];
  if (!defaultVariant) return false;
  const changed = defaultVariant.id !== defaultVariantId;
  if (changed)
    graph.updateComponent(setId, 'componentSet', {
      defaultVariantId: defaultVariant.id,
    });
  if (!variantAxes.every(isVariantAxis)) return changed;
  const { valuesOf } = readVariantProperties(
    variantAxes,
    staying,
    defaultVariant.id,
  );
  writeVariantProperties(
    graph,
    setId,
    variantAxes,
    new Map(staying.map(({ id }) => [id, valuesOf(id)!])),
  );
  return changed;
}
