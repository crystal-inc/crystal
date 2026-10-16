import { HookEnclosingComponentSets } from './HookEnclosingComponentSets';
import { hasComponent, type BaseNode } from '@repo/engine/nodes';
import {
  componentNodeAddressKey,
  componentIndexChangeInstances,
  type ComponentIndexReader,
  type ComponentIndexChange,
  type ComponentIndexChangeSource,
  type ComponentLayerAddress,
  type ComponentNodeAddress,
  type ResolvedComponentSet,
  type ComponentVariantAddress,
  type NodeLifecycleHooks,
  type SceneGraph,
} from '@repo/engine/scene';

import {
  PageComponentIndex,
  getOrCreate,
  layerPathKey,
} from './PageComponentIndex';

interface PendingComponentChange {
  allNodes: boolean;
  readonly nodeIds: Set<string>;
  readonly componentSetIds: Set<string>;
  readonly dependentInstances: Map<string, ComponentNodeAddress>;
  hasDependentSnapshot: boolean;
}

export interface WorkspaceComponentSetEntry {
  readonly address: ComponentNodeAddress;
  readonly node: BaseNode;
}

const EMPTY_IDS: ReadonlySet<string> = new Set();

/**
 * Live, page-qualified component index for one workspace.
 *
 * Engine consumes only the {@link ComponentIndexReader} surface. Workspace
 * additionally retains component-set discovery across pages. All logical
 * layer lookup is scoped by page, component set, variant, and complete path;
 * a ComponentLayerId is never a global key.
 */
export class ComponentRegistry
  implements ComponentIndexReader, ComponentIndexChangeSource
{
  private revision = 0;
  // Publication queue owned by this registry; only survives a synchronous hook
  // phase, bounded by its changed pages/nodes, and drained before scene fan-out.
  private batchDepth = 0;
  private enclosingSets: HookEnclosingComponentSets | undefined;
  private readonly pendingChanges = new Map<string, PendingComponentChange>();
  private readonly pages = new Map<string, PageComponentIndex>();
  private readonly reverseInstances = new Map<
    string,
    Map<string, Map<string, Set<string>>>
  >();
  private reverseInstancesDirty = false;
  /** Qualification retained only while a removed foreign source is missing. */
  private readonly removedSourceByReference = new Map<
    string,
    ComponentNodeAddress
  >();
  private readonly listeners = new Set<
    (change: ComponentIndexChange) => void
  >();

  subscribeComponentIndex(
    listener: (change: ComponentIndexChange) => void,
  ): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Stable scalar snapshot for reactive cross-page index consumers. */
  getRevision(): number {
    return this.revision;
  }

  /** Authoritative per-page instance presence after complete index hydration.
   * Unknown, incomplete, or replaced graphs return undefined so callers retain
   * full invalidation. Reads only this registry's maintained instance map. */
  getPageInstanceCount(pageId: string, graph: SceneGraph): number | undefined {
    const page = this.pages.get(pageId);
    return page?.graph === graph && page.complete
      ? page.instanceComponentSetIdByNodeId.size
      : undefined;
  }

  /** Direct and nested consumers, bounded and qualified by their owning page. */
  affectedInstances(
    change: ComponentIndexChange,
  ): readonly ComponentNodeAddress[] {
    const queue: ComponentNodeAddress[] = [];
    const queued = new Set<string>();
    const walked = new Set<string>();
    const enqueue = (address: ComponentNodeAddress) => {
      const key = componentNodeAddressKey(address);
      if (queued.size < 4096 && !queued.has(key)) {
        queued.add(key);
        queue.push(address);
      }
    };
    for (const address of componentIndexChangeInstances(this, change))
      enqueue(address);
    let work = 0;
    for (let i = 0; i < queue.length && work < 32768; i++) {
      const address = queue[i]!;
      const graph = this.pages.get(address.pageId)?.graph;
      let node = graph?.getNode(address.nodeId);
      while (node && graph && work++ < 32768) {
        const key = componentNodeAddressKey({
          pageId: address.pageId,
          nodeId: node.id,
        });
        if (walked.has(key)) break;
        walked.add(key);
        if (hasComponent(node, 'componentSet'))
          for (const consumer of this.getInstances({
            pageId: address.pageId,
            nodeId: node.id,
          }))
            enqueue(consumer);
        node =
          node.parentId === null ? undefined : graph.getNode(node.parentId);
      }
    }
    return queue;
  }

  /** Read-only point-in-time sources and qualification; no live graph reads survive.
   * Node values and child arrays are immutable structural snapshots. The caller
   * owns the returned reader's lifetime; it adds no subscriptions or cache.
   */
  captureReader(): ComponentIndexReader {
    const captured = new ComponentRegistry();
    for (const [pageId, page] of this.pages) {
      const nodes = page.graph.getAllNodes();
      const children = new Map<string, readonly string[]>();
      for (const node of nodes.values())
        if (node.parentId !== null && !children.has(node.parentId))
          children.set(node.parentId, page.graph.getChildIds(node.parentId));
      const childIds = (id: string | null) =>
        id === null ? [] : (children.get(id) ?? []);
      const childNodes = (id: string) =>
        childIds(id).flatMap((childId) => {
          const node = nodes.get(childId);
          return node ? [node] : [];
        });
      const descendants = (id: string): BaseNode[] => {
        const result: BaseNode[] = [];
        const visit = (parent: string) => {
          for (const node of childNodes(parent)) {
            result.push(node);
            visit(node.id);
          }
        };
        visit(id);
        return result;
      };
      captured.pages.set(
        pageId,
        page.captureReader({
          getNode: (id) => nodes.get(id),
          getAllNodes: () => nodes,
          getChildIds: childIds,
          getChildren: childNodes,
          getDescendants: descendants,
        }),
      );
    }
    for (const [key, address] of this.removedSourceByReference)
      captured.removedSourceByReference.set(key, address);
    captured.reverseInstancesDirty = true;
    return captured;
  }

  resolveComponentSet(
    reference: ComponentNodeAddress,
  ): ResolvedComponentSet | undefined {
    const referenceKey = componentNodeAddressKey(reference);
    const removed = this.removedSourceByReference.get(referenceKey);
    const sourcePageId =
      removed?.pageId ??
      resolvedPageId(
        reference.pageId,
        this.componentSetPages(reference.nodeId),
      );
    if (sourcePageId === undefined) return undefined;
    const page = this.pages.get(sourcePageId);
    const node = page?.graph.getNode(reference.nodeId);
    if (
      page === undefined ||
      node === undefined ||
      !page.componentSetIds.has(reference.nodeId)
    )
      return undefined;
    if (removed !== undefined)
      this.removedSourceByReference.delete(referenceKey);
    return {
      address: { pageId: sourcePageId, nodeId: reference.nodeId },
      node,
      scene: page.graph,
    };
  }

  getComponentSet(address: ComponentNodeAddress): BaseNode | undefined {
    const page = this.pages.get(address.pageId);
    if (!page?.componentSetIds.has(address.nodeId)) return undefined;
    return page.graph.getNode(address.nodeId);
  }

  getVariant(address: ComponentVariantAddress): BaseNode | undefined {
    const page = this.pages.get(address.pageId);
    if (
      page?.componentSetIdByVariantId.get(address.variantId) !==
      address.componentSetId
    ) {
      return undefined;
    }
    return page.graph.getNode(address.variantId);
  }

  /** Workspace-only ordered lookup used by stable axis-coordinate resolution. */
  getVariants(componentSet: ComponentNodeAddress): readonly BaseNode[] {
    const page = this.pages.get(componentSet.pageId);
    if (!page?.componentSetIds.has(componentSet.nodeId)) return [];
    const ids = page.variantIdsByComponentSetId.get(componentSet.nodeId);
    if (ids === undefined) return [];
    const result: BaseNode[] = [];
    for (const id of page.graph.getChildIds(componentSet.nodeId)) {
      if (!ids.has(id)) continue;
      const variant = page.graph.getNode(id);
      if (variant !== undefined) result.push(variant);
    }
    return result;
  }

  getVariantLayer(address: ComponentLayerAddress): BaseNode | undefined {
    const page = this.pages.get(address.pageId);
    if (
      page?.componentSetIdByVariantId.get(address.variantId) !==
      address.componentSetId
    ) {
      return undefined;
    }
    const nodeId = page.layerNodeIdByVariantIdAndPath
      .get(address.variantId)
      ?.get(layerPathKey(address.layerPath));
    return nodeId === undefined ? undefined : page.graph.getNode(nodeId);
  }

  getInstances(
    componentSet: ComponentNodeAddress,
  ): readonly ComponentNodeAddress[] {
    if (this.getComponentSet(componentSet) === undefined) return [];
    this.rebuildReverseInstancesIfDirty();
    const byPage = this.reverseInstances
      .get(componentSet.pageId)
      ?.get(componentSet.nodeId);
    if (byPage === undefined) return [];
    const result: ComponentNodeAddress[] = [];
    for (const [pageId, nodeIds] of byPage) {
      for (const nodeId of nodeIds) result.push({ pageId, nodeId });
    }
    return result;
  }

  /** Workspace-only discovery of component sets on one page. */
  getComponentSetIds(pageId: string): ReadonlySet<string> {
    return this.pages.get(pageId)?.componentSetIds ?? EMPTY_IDS;
  }

  /** Workspace-only discovery of component sets across every live page. */
  getAllComponentSets(): readonly WorkspaceComponentSetEntry[] {
    const result: WorkspaceComponentSetEntry[] = [];
    for (const [pageId, page] of this.pages) {
      for (const id of page.componentSetIds) {
        const node = page.graph.getNode(id);
        if (node) {
          result.push({ address: { pageId, nodeId: id }, node });
        }
      }
    }
    return result;
  }

  createHooksForPage(
    pageId: string,
    getGraph: () => SceneGraph,
  ): NodeLifecycleHooks {
    this.ensurePage(pageId, getGraph());
    return {
      withBatch: (publish) => this.withBatch(publish),
      onNodeAdded: (node) => {
        const graph = getGraph();
        const page = this.ensurePage(pageId, graph);
        if (page.reindexNodes([node])) this.reverseInstancesDirty = true;
        this.notify(
          pageId,
          node.id,
          componentSetAncestors(graph, node, this.enclosingSets),
        );
      },
      onNodeRemoved: (nodeId, node) => {
        const page = this.pages.get(pageId);
        if (page && page.untrackNode(nodeId)) this.reverseInstancesDirty = true;
        this.notify(
          pageId,
          nodeId,
          componentSetAncestors(getGraph(), node, this.enclosingSets),
        );
      },
      onNodeMetadataChanged: (nodeId) => {
        const graph = getGraph();
        const previous = this.pages.get(pageId)?.getIndexedNode(nodeId);
        const sourceSets = componentSetAncestors(
          graph,
          graph.getNode(nodeId),
          this.enclosingSets,
        );
        if (previous?.componentSet) sourceSets.push(nodeId);
        this.notify(pageId, nodeId, sourceSets);
      },
      onComponentChanged: (nodeId, componentKey) => {
        const graph = getGraph();
        const previous = this.pages.get(pageId)?.getIndexedNode(nodeId);
        if (componentKey === 'instance') {
          const currentSetId =
            graph.getNode(nodeId)?.components.instance?.componentSetId;
          for (const componentSetId of new Set([
            previous?.instanceComponentSetId,
            currentSetId,
          ])) {
            if (componentSetId === undefined) continue;
            this.removedSourceByReference.delete(
              componentNodeAddressKey({ pageId, nodeId: componentSetId }),
            );
          }
        }
        const sourceSets = componentSetAncestors(
          graph,
          graph.getNode(nodeId),
          this.enclosingSets,
        );
        if (previous?.componentSet) sourceSets.push(nodeId);
        this.notify(pageId, nodeId, sourceSets);
        if (
          componentKey !== 'componentSet' &&
          componentKey !== 'componentVariant' &&
          componentKey !== 'componentLayer' &&
          componentKey !== 'instance'
        ) {
          return;
        }
        this.reindexSubtree(pageId, graph, nodeId);
      },
      onNodeReparented: (nodeId, previousParentId) => {
        const graph = getGraph();
        const sourceSets = componentSetAncestors(
          graph,
          graph.getNode(nodeId),
          this.enclosingSets,
        );
        addEnclosingComponentSet(
          graph,
          previousParentId,
          sourceSets,
          this.enclosingSets,
        );
        this.reindexSubtree(pageId, graph, nodeId);
        this.notify(pageId, nodeId, sourceSets);
      },
    };
  }

  /** Replace one page's complete index from its hydrated graph. */
  rebuildPage(pageId: string, graph: SceneGraph): void {
    this.pages.delete(pageId);
    const page = this.ensurePage(pageId, graph);
    for (const node of graph.getAllNodes().values()) page.indexNode(node);
    page.complete = true;
    this.reverseInstancesDirty = true;
    this.notify(pageId, undefined, new Set(page.componentSetIds));
  }

  /** Replace every page index in one clear-first hydration pass. */
  rebuildPages(
    pages: Iterable<{ readonly pageId: string; readonly graph: SceneGraph }>,
  ): void {
    const pageEntries = [...pages];
    this.pages.clear();
    this.reverseInstances.clear();
    this.removedSourceByReference.clear();
    for (const { pageId, graph } of pageEntries) {
      const page = this.ensurePage(pageId, graph);
      for (const node of graph.getAllNodes().values()) page.indexNode(node);
    }
    // Commit completeness only after every hydrated page has been indexed.
    for (const { pageId } of pageEntries) {
      this.pages.get(pageId)!.complete = true;
    }
    this.reverseInstancesDirty = true;
    for (const { pageId } of pageEntries) {
      this.notify(
        pageId,
        undefined,
        new Set(this.pages.get(pageId)?.componentSetIds ?? []),
      );
    }
  }

  removePage(pageId: string): void {
    const componentSetIds = new Set(
      this.pages.get(pageId)?.componentSetIds ?? [],
    );
    const dependentInstances: ComponentNodeAddress[] = [];
    for (const componentSetId of componentSetIds) {
      for (const dependent of this.getInstances({
        pageId,
        nodeId: componentSetId,
      })) {
        dependentInstances.push(dependent);
        if (dependent.pageId !== pageId) {
          this.removedSourceByReference.set(
            componentNodeAddressKey({
              pageId: dependent.pageId,
              nodeId: componentSetId,
            }),
            { pageId, nodeId: componentSetId },
          );
        }
      }
    }
    this.pages.delete(pageId);
    this.reverseInstancesDirty = true;
    this.notify(
      pageId,
      undefined,
      componentSetIds,
      dependentInstances.length > 0 ? dependentInstances : undefined,
    );
  }

  private notify(
    pageId: string,
    nodeId: string | undefined,
    componentSetIds: ReadonlySet<string> | string[],
    dependentInstances?: readonly ComponentNodeAddress[],
  ): void {
    if (this.batchDepth === 0) {
      this.publish({
        pageId,
        ...(nodeId === undefined ? {} : { nodeIds: new Set([nodeId]) }),
        componentSetIds: Array.isArray(componentSetIds)
          ? new Set(componentSetIds)
          : componentSetIds,
        ...(dependentInstances ? { dependentInstances } : {}),
      });
      return;
    }
    let pending = this.pendingChanges.get(pageId);
    if (pending === undefined) {
      pending = {
        allNodes: false,
        nodeIds: new Set(),
        componentSetIds: new Set(),
        dependentInstances: new Map(),
        hasDependentSnapshot: false,
      };
      this.pendingChanges.set(pageId, pending);
    }
    if (nodeId === undefined) pending.allNodes = true;
    else pending.nodeIds.add(nodeId);
    for (const id of componentSetIds) pending.componentSetIds.add(id);
    if (dependentInstances !== undefined) {
      pending.hasDependentSnapshot = true;
      for (const address of dependentInstances)
        pending.dependentInstances.set(
          componentNodeAddressKey(address),
          address,
        );
    }
  }

  private withBatch(publish: () => void): void {
    const previous = this.enclosingSets;
    const enclosingSets = new HookEnclosingComponentSets();
    this.enclosingSets = enclosingSets;
    this.batchDepth += 1;
    try {
      publish();
    } finally {
      this.enclosingSets = previous;
      try {
        enclosingSets.dispose();
      } finally {
        this.batchDepth -= 1;
        if (this.batchDepth === 0) this.flushChanges();
      }
    }
  }

  private flushChanges(): void {
    // Detach before dispatch: a failing/reentrant listener cannot retain an old
    // payload into a later observer phase.
    const publications = [...this.pendingChanges];
    this.pendingChanges.clear();
    for (const [pageId, pending] of publications) {
      if (pending.hasDependentSnapshot) {
        // Explicit removal snapshots must not hide live consumers of other
        // sources folded into the same publication.
        for (const nodeId of pending.componentSetIds)
          for (const address of this.getInstances({ pageId, nodeId }))
            pending.dependentInstances.set(
              componentNodeAddressKey(address),
              address,
            );
      }
      this.publish({
        pageId,
        ...(pending.allNodes ? {} : { nodeIds: pending.nodeIds }),
        componentSetIds: pending.componentSetIds,
        ...(pending.hasDependentSnapshot
          ? { dependentInstances: [...pending.dependentInstances.values()] }
          : {}),
      });
    }
  }

  private publish(change: ComponentIndexChange): void {
    this.revision += 1;
    // Match scene observer dispatch: one broken listener must not suppress the
    // coherent update for every other subscriber or interrupt index maintenance.
    for (const listener of [...this.listeners]) {
      try {
        listener(change);
      } catch (error) {
        console.error('[ComponentRegistry] subscriber failed', error);
      }
    }
  }

  private ensurePage(pageId: string, graph: SceneGraph): PageComponentIndex {
    const existing = this.pages.get(pageId);
    if (existing) {
      if (existing.graph !== graph) {
        existing.graph = graph;
        existing.complete = false;
      }
      return existing;
    }
    const created = new PageComponentIndex(graph);
    this.pages.set(pageId, created);
    return created;
  }

  private componentSetPages(componentSetId: string): readonly string[] {
    const result: string[] = [];
    for (const [pageId, page] of this.pages) {
      if (page.componentSetIds.has(componentSetId)) result.push(pageId);
    }
    return result;
  }

  private reindexSubtree(
    pageId: string,
    graph: SceneGraph,
    rootId: string,
  ): void {
    const root = graph.getNode(rootId);
    if (!root) return;
    const page = this.ensurePage(pageId, graph);
    const nodes = [root, ...graph.getDescendants(rootId)];
    if (page.reindexNodes(nodes)) this.reverseInstancesDirty = true;
  }

  private rebuildReverseInstances(): void {
    this.reverseInstances.clear();
    const setPagesById = new Map<string, string[]>();
    for (const [pageId, page] of this.pages) {
      for (const setId of page.componentSetIds) {
        const pageIds = getOrCreate(setPagesById, setId, () => []);
        pageIds.push(pageId);
      }
    }

    for (const [instancePageId, page] of this.pages) {
      for (const [
        instanceId,
        componentSetId,
      ] of page.instanceComponentSetIdByNodeId) {
        const sourcePageId = resolvedPageId(
          instancePageId,
          setPagesById.get(componentSetId) ?? [],
        );
        if (sourcePageId === undefined) continue;
        const bySet = getOrCreate(
          this.reverseInstances,
          sourcePageId,
          () => new Map(),
        );
        const byPage = getOrCreate(bySet, componentSetId, () => new Map());
        const nodeIds = getOrCreate(byPage, instancePageId, () => new Set());
        nodeIds.add(instanceId);
      }
    }
    this.reverseInstancesDirty = false;
  }

  private rebuildReverseInstancesIfDirty(): void {
    if (this.reverseInstancesDirty) this.rebuildReverseInstances();
  }
}

function resolvedPageId(
  preferredPageId: string,
  sourcePageIds: readonly string[],
): string | undefined {
  return sourcePageIds.includes(preferredPageId)
    ? preferredPageId
    : sourcePageIds.length === 1
      ? sourcePageIds[0]
      : undefined;
}

function componentSetAncestors(
  graph: SceneGraph,
  node: BaseNode | undefined,
  enclosingSets?: HookEnclosingComponentSets,
): string[] {
  // Deduplicate once in the publication owner, rather than in each hook.
  const result: string[] = [];
  if (node === undefined) return result;
  if (hasComponent(node, 'componentSet')) result.push(node.id);
  addEnclosingComponentSet(graph, node.parentId, result, enclosingSets);
  return result;
}

function addEnclosingComponentSet(
  graph: SceneGraph,
  parentId: string | null,
  result: string[],
  enclosingSets?: HookEnclosingComponentSets,
): void {
  let queryId: unknown = parentId;
  let current = parentId === null ? undefined : graph.getNode(parentId);
  if (current === undefined) return;
  const visited = new Set<string>();
  let first: BaseNode | undefined;
  let firstQuery: unknown;
  let prefix = 0;
  while (current !== undefined) {
    if (visited.has(current.id)) return;
    visited.add(current.id);
    if (hasComponent(current, 'componentSet')) {
      result.push(current.id);
      return;
    }
    if (prefix++ === 0) {
      first = current;
      firstQuery = queryId;
    }
    const secondQuery = queryId;
    const second = current;
    // Keep both original parent reads and callee-before-argument evaluation.
    current =
      current.parentId === null
        ? undefined
        : graph.getNode((queryId = current.parentId));
    if (
      prefix === 2 &&
      first &&
      current &&
      enclosingSets?.appendTail(
        graph,
        queryId,
        current,
        [
          [firstQuery, first],
          [secondQuery, second],
        ],
        visited,
        result,
      )
    )
      return;
  }
}
