import { hasComponent, type BaseNode } from '@repo/engine/nodes';
import {
  isPublishedNodeSnapshot,
  readNativeHookPublication,
  type SceneGraph,
} from '@repo/engine/scene';
import { createCacheScope } from '@repo/shared';

type ParentPrefix = readonly [
  readonly [unknown, BaseNode],
  readonly [unknown, BaseNode],
];

/** One synchronous hook batch owns nearest-family answers, bounded by its
 * visited graphs/ancestors. Each graph version clears its registered Map; finally
 * disposal before subscriber dispatch releases every key. No node or payload is retained. */
export class HookEnclosingComponentSets {
  private readonly scope = createCacheScope();
  private readonly graphs = this.scope.map<
    SceneGraph,
    {
      readonly version: number;
      readonly nearest: Map<string, string | null>;
    }
  >();

  appendTail(
    graph: SceneGraph,
    start: unknown,
    firstTail: BaseNode,
    prefix: ParentPrefix,
    visitedPrefix: ReadonlySet<string>,
    result: string[],
  ): boolean {
    const version = readNativeHookPublication(graph);
    if (version === undefined || 'componentSet' in Object.prototype)
      return false;
    const [[firstQuery, first], [secondQuery, second]] = prefix;
    // Header equality alone is insufficient if a foreign reader was restored.
    if (
      typeof firstQuery !== 'string' ||
      typeof secondQuery !== 'string' ||
      typeof start !== 'string' ||
      !isPublishedNodeSnapshot(first) ||
      !isPublishedNodeSnapshot(second) ||
      !isPublishedNodeSnapshot(firstTail) ||
      graph.getNode(firstQuery) !== first ||
      graph.getNode(secondQuery) !== second ||
      graph.getNode(start) !== firstTail ||
      ownedParent(first, firstQuery) !== secondQuery ||
      ownedParent(second, secondQuery) !== start ||
      ownedParent(firstTail, start) === undefined
    )
      return false;
    let entry = this.graphs.get(graph);
    if (entry?.version !== version) {
      const nearest = entry?.nearest ?? this.scope.map<string, string | null>();
      nearest.clear();
      entry = { version, nearest };
      this.graphs.set(graph, entry);
    }
    const path = new Set<string>();
    let query: string | null = start;
    let current: BaseNode | undefined = firstTail;
    let nearest: string | null = null;
    while (query !== null) {
      if (visitedPrefix.has(query) || path.has(query)) return false;
      const known = entry.nearest.get(query);
      if (known !== undefined) {
        nearest = known;
        break;
      }
      if (current === undefined) break;
      const parent = ownedParent(current, query);
      if (parent === undefined) return false;
      path.add(query);
      if (hasComponent(current, 'componentSet')) {
        nearest = query;
        break;
      }
      query = parent;
      current = query === null ? undefined : graph.getNode(query);
    }
    if (
      readNativeHookPublication(graph) !== version ||
      'componentSet' in Object.prototype
    )
      return false;
    for (const id of path) entry.nearest.set(id, nearest);
    if (nearest !== null) result.push(nearest);
    return true;
  }

  dispose(): void {
    this.scope.dispose();
  }
}

/** Called only after closed native identity, or on its ordinary native getNode. */
function ownedParent(
  node: BaseNode,
  query: unknown,
): string | null | undefined {
  if (
    !isPublishedNodeSnapshot(node) ||
    typeof query !== 'string' ||
    node.id !== query
  )
    return undefined;
  const componentSet = Object.getOwnPropertyDescriptor(
    node.components,
    'componentSet',
  );
  if (componentSet && !('value' in componentSet)) return undefined;
  const parent = node.parentId;
  return parent === null || typeof parent === 'string' ? parent : undefined;
}
