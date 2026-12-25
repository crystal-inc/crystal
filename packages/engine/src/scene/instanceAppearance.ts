import type { BaseNode, NodeComponents } from '../nodes/types';
import type {
  CollectionItem,
  CollectionKey,
  SceneGraphLike,
} from './SceneGraphLike';
import type { ComponentIndexReader } from './ComponentIndexReader';

/**
 * Resolve the visual body of an instance root from its active variant.
 * Placement remains instance-owned, while the selected variant keeps its own
 * appearance scope. Callers wrap this body in the physical instance appearance
 * so visibility, opacity, and blend mode compose in the same order as the
 * raster scene walk. Container silhouette and absent appearance collections
 * remain source-owned. Explicit instance collections, including empty ones,
 * override the source collection.
 */
export function resolveEffectiveInstanceBody(
  resolved: BaseNode,
  variant: BaseNode | undefined,
): BaseNode {
  if (variant === undefined) return resolved;
  const components = {
    ...variant.components,
    ...resolved.components,
    transform: resolved.components.transform,
    appearance: variant.components.appearance,
    children: variant.components.children,
    cornerRadius: variant.components.cornerRadius,
    cornerSmoothing: variant.components.cornerSmoothing,
    // A component's prototype is not inherited: only the instance's own.
    prototype: resolved.components.prototype,
  };
  for (const key of ['fills', 'strokes', 'effects'] as const) {
    if (resolved.components[key] === undefined) {
      components[key] = variant.components[key] as never;
    }
  }
  return { ...resolved, components };
}

/**
 * Build the outer appearance scope for a resolved instance occurrence.
 * Geometry, clipping, effects, and appearance collections stay on the selected
 * variant body; only placement and the physical instance appearance belong to
 * this wrapper.
 */
export function resolveInstanceAppearanceWrapper(resolved: BaseNode): BaseNode {
  return {
    ...resolved,
    components: {
      transform: resolved.components.transform,
      appearance: resolved.components.appearance,
    },
  };
}

/**
 * Resolve one appearance collection as it is presented by a node.
 *
 * An instance's own collection component is an explicit whole-collection
 * override. When it is absent, the active variant remains the source of truth.
 * Presence is checked independently from item count, so an explicit empty
 * collection still overrides a non-empty variant collection.
 */
function resolveInstanceCollection<K extends CollectionKey>(
  graph: Pick<SceneGraphLike, 'getNode'>,
  node: BaseNode,
  key: K,
): NonNullable<NodeComponents[K]> | undefined {
  const own = node.components[key];
  if (own !== undefined) return own as NonNullable<NodeComponents[K]>;

  const instance = node.components.instance;
  if (instance === undefined) return undefined;
  return graph.getNode(instance.variantId)?.components[key] as
    NonNullable<NodeComponents[K]> | undefined;
}

/**
 * The same resolution as `resolveInstanceCollection`, unwrapped to the ITEMS.
 *
 * Every appearance component stores its items under a field named after the
 * collection itself (`fills.fills`, `strokes.strokes`, `effects.effects`), so
 * that unwrapping is uniform, but only if it is written once. Left to callers
 * it becomes a per-collection switch at every site that needs the items, which
 * is how the same three-way branch ends up copied across the property hooks and
 * the value-source writer.
 */
export function resolveInstanceCollectionItems<K extends CollectionKey>(
  graph: Pick<SceneGraphLike, 'getNode'>,
  node: BaseNode,
  key: K,
): readonly CollectionItem<K>[] | undefined {
  const collection = resolveInstanceCollection(graph, node, key);
  return collection === undefined
    ? undefined
    : (collection as Record<K, readonly CollectionItem<K>[]>)[key];
}

export interface ResolveInstanceCollectionItemsInput {
  readonly pageId: string;
  readonly graph: Pick<SceneGraphLike, 'getNode'>;
  readonly components: ComponentIndexReader;
}

/**
 * Resolve one effective instance collection through the page-qualified
 * component index. The active graph remains the fallback for detached or
 * legacy source-less instances, while a resolved source scene is authoritative
 * for cross-page components.
 */
export function resolveInstanceCollectionItemsFromSource<
  K extends CollectionKey,
>(
  input: ResolveInstanceCollectionItemsInput,
  node: BaseNode,
  key: K,
): readonly CollectionItem<K>[] | undefined {
  const source = resolveInstanceCollectionSource(input, node, key);
  const collection = source?.components[key];
  return collection === undefined
    ? undefined
    : (collection as Record<K, readonly CollectionItem<K>[]>)[key];
}

/** The owner of an effective collection also owns its authored value sources. */
export function resolveInstanceCollectionSource(
  input: ResolveInstanceCollectionItemsInput,
  node: BaseNode,
  key: CollectionKey,
): BaseNode | undefined {
  if (node.components[key] !== undefined) return node;
  const instance = node.components.instance;
  if (instance === undefined) return undefined;
  const source = input.components.resolveComponentSet({
    pageId: input.pageId,
    nodeId: instance.componentSetId,
  });
  return source
    ? input.components.getVariant({
        pageId: source.address.pageId,
        componentSetId: source.address.nodeId,
        variantId: instance.variantId,
      })
    : input.graph.getNode(instance.variantId);
}

/**
 * Store the first whole-collection override for an inheriting instance.
 * Returns `false` when the node is not an instance or already owns the
 * collection, allowing callers to keep using item-level CRDT edits afterward.
 */
export function materializeInstanceCollectionOverride<K extends CollectionKey>(
  graph: Pick<SceneGraphLike, 'getNode' | 'replaceCollectionItems'>,
  nodeId: string,
  key: K,
  items: readonly CollectionItem<K>[],
): boolean {
  const node = graph.getNode(nodeId);
  if (
    node?.components.instance === undefined ||
    node.components[key] !== undefined
  ) {
    return false;
  }
  graph.replaceCollectionItems(nodeId, key, items);
  return true;
}
