import { hasComponent, type BaseNode } from '@repo/engine/nodes';
import {
  componentIndexChangeInstances,
  componentNodeAddressKey,
  type ComponentIndexChange,
  type ComponentNodeAddress,
  type ComponentIndexReader,
  type SceneGraphLike,
} from '@repo/engine/scene';

/** The hierarchy a source-set lookup walks: committed, or an overlay's effective one. */
export interface ComponentSourceHierarchy {
  getNode(id: string): BaseNode | undefined;
  getParentId(id: string, node: BaseNode): string | null | undefined;
}

export function committedHierarchy(
  graph: Pick<SceneGraphLike, 'getNode'>,
): ComponentSourceHierarchy {
  return {
    getNode: (id) => graph.getNode(id),
    getParentId: (_id, node) => node.parentId,
  };
}

/**
 * The component sets `ids` belong to: each id's nearest enclosing set, and a
 * set id itself together with the set enclosing it. Every node is read once:
 * shared ancestor chains are cached for the call.
 */
export function owningComponentSetIds(
  hierarchy: ComponentSourceHierarchy,
  ids: Iterable<string>,
): Set<string> {
  // Nearest set at or above each walked id.
  const owners = new Map<string, string | null>();
  const result = new Set<string>();
  for (const start of ids) {
    const path = new Set<string>();
    let current: string | null | undefined = start;
    let owner: string | null = null;
    let first = true;
    while (current != null) {
      const known = first ? undefined : owners.get(current);
      if (known !== undefined) {
        owner = known;
        break;
      }
      // A cycle in a merged hierarchy ends the walk ownerless.
      if (path.has(current)) break;
      const node = hierarchy.getNode(current);
      if (node === undefined) break;
      if (hasComponent(node, 'componentSet')) {
        if (!first) {
          owner = node.id;
          break;
        }
        result.add(node.id);
        owners.set(node.id, node.id);
      } else path.add(current);
      first = false;
      current = hierarchy.getParentId(current, node);
    }
    for (const id of path) owners.set(id, owner);
    if (owner !== null) result.add(owner);
  }
  return result;
}

/** Active-page instances whose geometry reads a changed source: the instances of
 * the sets (or of an index `change`), then, an occurrence renders the instances
 * nested in its source, those of every set a consumer sits in, to a fixpoint.
 * The sets of other pages on that way are added to `elsewhere`. */
export function componentSourceConsumers(
  scope: {
    readonly pageId: string;
    readonly graph: Pick<SceneGraphLike, 'getNode'>;
    readonly components: ComponentIndexReader;
  },
  changed: ComponentIndexChange | Iterable<string>,
  elsewhere?: ComponentNodeAddress[],
): Set<string> {
  const { pageId, graph, components } = scope;
  const consumers = new Set<string>();
  const visitedSets = new Set<string>();
  const visitedElsewhere = new Set<string>();
  let pending: readonly ComponentNodeAddress[] =
    Symbol.iterator in changed
      ? [...changed].flatMap((nodeId) => {
          visitedSets.add(nodeId);
          return components.getInstances({ pageId, nodeId });
        })
      : componentIndexChangeInstances(components, changed);
  const hierarchy = committedHierarchy(graph);
  while (pending.length > 0) {
    const found: string[] = [];
    const foundElsewhere: ComponentNodeAddress[] = [];
    for (const instance of pending) {
      if (instance.pageId !== pageId) {
        foundElsewhere.push(instance);
        continue;
      }
      if (consumers.has(instance.nodeId)) continue;
      if (graph.getNode(instance.nodeId)?.components.instance === undefined)
        continue;
      consumers.add(instance.nodeId);
      found.push(instance.nodeId);
    }
    const next: ComponentNodeAddress[] = [];
    for (const setId of owningComponentSetIds(hierarchy, found)) {
      if (visitedSets.has(setId)) continue;
      visitedSets.add(setId);
      for (const instance of components.getInstances({ pageId, nodeId: setId }))
        next.push(instance);
    }
    if (foundElsewhere.length > 0)
      for (const set of components.getEnclosingComponentSets?.(
        foundElsewhere,
      ) ?? []) {
        const key = componentNodeAddressKey(set);
        if (visitedElsewhere.has(key)) continue;
        visitedElsewhere.add(key);
        elsewhere?.push(set);
        for (const instance of components.getInstances(set))
          next.push(instance);
      }
    pending = next;
  }
  return consumers;
}
