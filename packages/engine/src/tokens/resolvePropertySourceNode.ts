import type { BaseNode } from '../nodes/types';
import type { ResolvedSceneTarget } from '../scene/resolveSceneTarget';
import { COLLECTION_KEYS } from '../scene/SceneGraphLike';
import {
  resolveInstanceCollectionSource,
  type ResolveInstanceCollectionItemsInput,
} from '../scene/instanceAppearance';
import {
  bindingTargetToPropertyTarget,
  parseBindingTargetKey,
} from './binding/targets';

/**
 * Property sources read the same collections and source owners as Properties.
 * An absent instance collection inherits; an explicit empty one stays empty.
 * Placement and every other component remain owned by the resolved occurrence.
 */
export function resolvePropertySourceNode(
  input: ResolveInstanceCollectionItemsInput,
  resolved: ResolvedSceneTarget,
): BaseNode {
  const { node } = resolved;
  if (node.components.instance === undefined) return node;
  const components = { ...node.components };
  const sources = { ...components.valueSources?.sources };
  let inherited = false;
  for (const collection of COLLECTION_KEYS) {
    if (components[collection] !== undefined) continue;
    const owner =
      resolved.target.kind === 'instance-layer'
        ? resolved.activeVariant
        : resolveInstanceCollectionSource(input, node, collection);
    if (owner?.components[collection] === undefined) continue;
    components[collection] = owner.components[collection] as never;
    inherited = true;
    for (const [key, source] of Object.entries(
      owner.components.valueSources?.sources ?? {},
    )) {
      try {
        const property = bindingTargetToPropertyTarget(
          parseBindingTargetKey(key),
        );
        if (
          property.kind === 'collection-item-field' &&
          property.component === collection &&
          sources[key] === undefined
        )
          sources[key] = source;
      } catch {
        // Malformed source keys cannot drive an inherited collection.
      }
    }
  }
  if (!inherited) return node;
  if (Object.keys(sources).length > 0) components.valueSources = { sources };
  return { ...node, components };
}
