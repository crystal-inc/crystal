import {
  hasComponent,
  type BaseNode,
  type NodeComponents,
} from '@repo/engine/nodes';
import {
  VariantLayerIndex,
  componentNodeAddressKey,
  visitSceneHierarchy,
  isComponentSourcePlacementChange,
  componentIndexChangeInstances,
} from '@repo/engine/scene';
import type {
  ComponentIndexReader,
  ComponentIndexChange,
  ComponentIndexChangeSource,
  ComponentLayerAddress,
  ComponentNodeAddress,
  ResolvedComponentSet,
  ComponentVariantAddress,
  NodeLifecycleHooks,
  SceneGraphLike,
} from '@repo/engine/scene';

interface PendingComponentChange {
  allNodes: boolean;
  /** Each changed node's touched components, `null` when it changed whole. */
  readonly nodes: Map<string, Set<keyof NodeComponents> | null>;
  readonly componentSetIds: Set<string>;
  readonly dependentInstances: Map<string, ComponentNodeAddress>;
  hasDependentSnapshot: boolean;
}

interface IndexedLayer {
  readonly variantId: string;
  readonly pathKey: string;
}

interface IndexedNode {
  readonly componentSet: boolean;
  readonly variantId?: string;
  readonly variantComponentSetId?: string;
  readonly layer?: IndexedLayer;
  readonly instanceComponentSetId?: string;
}

interface PageComponentIndex {
  graph: Pick<
    SceneGraphLike,
    | 'getNode'
    | 'getChildIds'
    | 'getChildren'
    | 'getDescendants'
    | 'getAllNodes'
    | 'captureSettledChildOrder'
  >;
  complete: boolean;
  readonly componentSetIds: Set<string>;
  readonly componentSetIdByVariantId: Map<string, string>;
  readonly variantIdsByComponentSetId: Map<string, Set<string>>;
  readonly layerNodeIdByVariantIdAndPath: Map<
    string,
    VariantLayerIndex<string>
  >;
  readonly indexedByNodeId: Map<string, IndexedNode>;
  readonly instanceComponentSetIdByNodeId: Map<string, string>;
  /** Component-set ids a node's own data names as an instance swap. */
  readonly swapRefs: NodeRefs;
  /** Token Theme ids a node's own Theme override, or one it carries for a layer, names. */
  readonly themeRefs: NodeRefs;
}

/** Values each node names, and the nodes naming each value. */
interface NodeRefs {
  readonly byNode: Map<string, ReadonlySet<string>>;
  readonly byValue: Map<string, Set<string>>;
}

export interface WorkspaceComponentSetEntry {
  readonly address: ComponentNodeAddress;
  readonly node: BaseNode;
}

/** A reference whose original foreign source page was removed. */
export interface RemovedComponentSource {
  readonly reference: ComponentNodeAddress;
  readonly sourcePageId: string;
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
    RemovedComponentSource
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
  getPageInstanceCount(
    pageId: string,
    graph: SceneGraphLike,
  ): number | undefined {
    const page = this.pages.get(pageId);
    return page?.graph === graph && page.complete
      ? page.instanceComponentSetIdByNodeId.size
      : undefined;
  }

  /**
   * All direct and transitive consumers, qualified by page. Invalidation needs
   * the full closure. A decorative observer may explicitly request a sample.
   */
  affectedInstances(
    change: ComponentIndexChange,
    sample?: { maxInstances: number; maxAncestorVisits: number },
  ): readonly ComponentNodeAddress[] {
    const queue: ComponentNodeAddress[] = [];
    const queued = new Set<string>();
    const walked = new Set<string>();
    const enqueue = (address: ComponentNodeAddress) => {
      const key = componentNodeAddressKey(address);
      if (!queued.has(key)) {
        queued.add(key);
        queue.push(address);
      }
    };
    const maxInstances = sample?.maxInstances ?? Infinity;
    const maxAncestorVisits = sample?.maxAncestorVisits ?? Infinity;
    if (maxInstances <= 0) return queue;
    for (const address of componentIndexChangeInstances(this, change)) {
      enqueue(address);
      if (queue.length >= maxInstances) return queue;
    }
    for (let i = 0; i < queue.length; i++) {
      const address = queue[i]!;
      const graph = this.pages.get(address.pageId)?.graph;
      if (!graph) continue;
      let node = graph.getNode(address.nodeId);
      while (node) {
        if (walked.size >= maxAncestorVisits) return queue;
        const key = componentNodeAddressKey({
          pageId: address.pageId,
          nodeId: node.id,
        });
        if (walked.has(key)) break;
        walked.add(key);
        if (hasComponent(node, 'componentSet')) {
          for (const consumer of this.getInstances({
            pageId: address.pageId,
            nodeId: node.id,
          })) {
            enqueue(consumer);
            if (queue.length >= maxInstances) return queue;
          }
        }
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
      const children =
        page.graph.captureSettledChildOrder?.() ??
        (() => {
          const order = new Map<string, readonly string[]>();
          for (const node of nodes.values())
            if (node.parentId !== null && !order.has(node.parentId))
              order.set(node.parentId, page.graph.getChildIds(node.parentId));
          return order;
        })();
      const childIds = (id: string | null) =>
        id === null ? [] : (children.get(id) ?? []);
      const childNodes = (id: string) =>
        childIds(id).flatMap((childId) => {
          const node = nodes.get(childId);
          return node ? [node] : [];
        });
      const descendants = (id: string): BaseNode[] => {
        const result: BaseNode[] = [];
        visitSceneHierarchy(childIds(id), (childId) => {
          const node = nodes.get(childId);
          if (!node) return;
          result.push(node);
          return childIds(node.id);
        });
        return result;
      };
      captured.pages.set(pageId, {
        graph: {
          getNode: (id) => nodes.get(id),
          getAllNodes: () => nodes,
          getChildIds: childIds,
          getChildren: childNodes,
          getDescendants: descendants,
        },
        complete: page.complete,
        componentSetIds: new Set(page.componentSetIds),
        componentSetIdByVariantId: new Map(page.componentSetIdByVariantId),
        variantIdsByComponentSetId: new Map(
          [...page.variantIdsByComponentSetId].map(([id, ids]) => [
            id,
            new Set(ids),
          ]),
        ),
        layerNodeIdByVariantIdAndPath: new Map(
          [...page.layerNodeIdByVariantIdAndPath].map(([id, layers]) => [
            id,
            layers.copy(),
          ]),
        ),
        indexedByNodeId: new Map(),
        instanceComponentSetIdByNodeId: new Map(
          page.instanceComponentSetIdByNodeId,
        ),
        swapRefs: copyRefs(page.swapRefs),
        themeRefs: copyRefs(page.themeRefs),
      });
    }
    captured.restoreRemovedSources(this.removedSourceByReference.values());
    captured.reverseInstancesDirty = true;
    return captured;
  }

  /** Removed-source qualifications are transient registry state, separate from the page graphs. */
  *removedSourcesOnPages(
    pageIds: ReadonlySet<string>,
  ): Iterable<RemovedComponentSource> {
    for (const removed of this.removedSourceByReference.values())
      if (pageIds.has(removed.reference.pageId)) yield removed;
  }

  /** Restore a detached reader's qualifications after its page graphs have been populated. */
  restoreRemovedSources(removed: Iterable<RemovedComponentSource>): void {
    for (const entry of removed)
      this.removedSourceByReference.set(
        componentNodeAddressKey(entry.reference),
        entry,
      );
  }

  resolveComponentSet(
    reference: ComponentNodeAddress,
  ): ResolvedComponentSet | undefined {
    const referenceKey = componentNodeAddressKey(reference);
    const removed = this.removedSourceByReference.get(referenceKey);
    const sourcePageId =
      removed?.sourcePageId ??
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

  alternateVariantLayers(address: ComponentVariantAddress) {
    const page = this.pages.get(address.pageId);
    if (
      page?.componentSetIdByVariantId.get(address.variantId) !==
      address.componentSetId
    )
      return;
    const layers = page.layerNodeIdByVariantIdAndPath.get(address.variantId);
    if (!layers?.hasSharedPaths) return;
    return function* (path: readonly string[]) {
      for (const id of layers.alternates(layerPathKey(path))) {
        const node = page.graph.getNode(id);
        if (node) yield node;
      }
    };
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

  getEnclosingComponentSets(
    instances: readonly ComponentNodeAddress[],
  ): readonly ComponentNodeAddress[] {
    const result: ComponentNodeAddress[] = [];
    // Instances share most of their ancestors: each is read once.
    const walked = new Map<string, Set<string>>();
    for (const { pageId, nodeId } of instances) {
      const page = this.pages.get(pageId);
      if (page === undefined || page.componentSetIds.size === 0) continue;
      let seen = walked.get(pageId);
      if (seen === undefined) walked.set(pageId, (seen = new Set()));
      let id: string | null = nodeId;
      while (id !== null && !seen.has(id)) {
        seen.add(id);
        if (page.componentSetIds.has(id)) result.push({ pageId, nodeId: id });
        id = page.graph.getNode(id)?.parentId ?? null;
      }
    }
    return result;
  }

  /** Nodes whose own data names `componentSetId` as a swap (a set's swap default,
   * an instance's property value or slot override). The value resolves on the
   * page of the slot's component, so every page is matched: a superset. */
  getSwapReferences(componentSetId: string): readonly ComponentNodeAddress[] {
    const result: ComponentNodeAddress[] = [];
    for (const [pageId, page] of this.pages) {
      for (const nodeId of page.swapRefs.byValue.get(componentSetId) ?? [])
        result.push({ pageId, nodeId });
    }
    return result;
  }

  /** Component sets whose definition names `componentSet`: a layer shows it, or
   * a swap default, value or override does. By id for the latter: a superset. */
  getReferringComponentSets(
    componentSet: ComponentNodeAddress,
  ): readonly ComponentNodeAddress[] {
    const result = new Map<string, ComponentNodeAddress>();
    for (const { pageId, nodeId } of [
      ...this.getInstances(componentSet),
      ...this.getSwapReferences(componentSet.nodeId),
    ]) {
      const graph = this.pages.get(pageId)?.graph;
      if (!graph) continue;
      for (const id of componentSetAncestors(graph, graph.getNode(nodeId))) {
        const address = { pageId, nodeId: id };
        result.set(componentNodeAddressKey(address), address);
      }
    }
    return [...result.values()];
  }

  /** Nodes whose own Theme override, or one they carry for an instance layer,
   * names `themeId` in any Group, on every page whose graph is bound. */
  getThemeReferences(themeId: string): readonly ComponentNodeAddress[] {
    const result: ComponentNodeAddress[] = [];
    for (const [pageId, page] of this.pages) {
      for (const nodeId of page.themeRefs.byValue.get(themeId) ?? [])
        result.push({ pageId, nodeId });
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
    getGraph: () => SceneGraphLike,
  ): NodeLifecycleHooks {
    this.ensurePage(pageId, getGraph());
    const parentOf = (id: string) => getGraph().getParent(id);
    return {
      withBatch: (publish) => this.withBatch(publish),
      onNodeAdded: (node) => {
        const graph = getGraph();
        const page = this.ensurePage(pageId, graph);
        this.reindexNodes(page, [node]);
        this.notify(pageId, node.id, componentSetAncestors(graph, node));
      },
      onNodeRemoved: (nodeId, node) => {
        const page = this.pages.get(pageId);
        if (page && this.untrackNode(page, nodeId))
          this.reverseInstancesDirty = true;
        this.notify(pageId, nodeId, componentSetAncestors(getGraph(), node));
      },
      onNodeMetadataChanged: (nodeId) => {
        const graph = getGraph();
        const previous = this.pages.get(pageId)?.indexedByNodeId.get(nodeId);
        const sourceSets = componentSetAncestors(graph, graph.getNode(nodeId));
        if (previous?.componentSet) sourceSets.add(nodeId);
        this.notify(pageId, nodeId, sourceSets);
      },
      onComponentChanged: (nodeId, componentKey, facts) => {
        const graph = getGraph();
        const previous = this.pages.get(pageId)?.indexedByNodeId.get(nodeId);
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
        const node = graph.getNode(nodeId);
        const placementOnly =
          componentKey === 'transform' &&
          facts?.positionOnly === true &&
          isComponentSourcePlacementChange(node, node, parentOf);
        const sourceSets = placementOnly
          ? new Set<string>()
          : componentSetAncestors(graph, node);
        if (!placementOnly && previous?.componentSet) sourceSets.add(nodeId);
        this.notify(pageId, nodeId, sourceSets, { touched: componentKey });
        if (
          node !== undefined &&
          (componentKey === 'themeOverrides' ||
            componentKey === 'instanceOverrides')
        ) {
          const page = this.ensurePage(pageId, graph);
          trackRefs(page.themeRefs, nodeId, themeOverrideValues(node));
        }
        if (
          node !== undefined &&
          (componentKey === 'componentProperties' ||
            componentKey === 'componentPropertyDefs' ||
            componentKey === 'instanceOverrides')
        ) {
          const page = this.ensurePage(pageId, graph);
          trackRefs(page.swapRefs, nodeId, componentSwapValues(node));
          return;
        }
        if (componentKey === 'themeOverrides') return;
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
        const sourceSets = componentSetAncestors(graph, graph.getNode(nodeId));
        addEnclosingComponentSet(graph, previousParentId, sourceSets);
        this.reindexSubtree(pageId, graph, nodeId);
        this.notify(pageId, nodeId, sourceSets);
      },
    };
  }

  /** Replace one page's complete index from its hydrated graph. */
  rebuildPage(pageId: string, graph: SceneGraphLike): void {
    this.pages.delete(pageId);
    const page = this.ensurePage(pageId, graph);
    for (const node of graph.getAllNodes().values()) this.indexNode(page, node);
    page.complete = true;
    this.reverseInstancesDirty = true;
    this.notify(pageId, undefined, new Set(page.componentSetIds));
  }

  /** Replace every page index in one clear-first hydration pass. */
  rebuildPages(
    pages: Iterable<{
      readonly pageId: string;
      readonly graph: SceneGraphLike;
    }>,
  ): void {
    const pageEntries = [...pages];
    this.pages.clear();
    this.reverseInstances.clear();
    this.removedSourceByReference.clear();
    for (const { pageId, graph } of pageEntries) {
      const page = this.ensurePage(pageId, graph);
      for (const node of graph.getAllNodes().values())
        this.indexNode(page, node);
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
          const reference = {
            pageId: dependent.pageId,
            nodeId: componentSetId,
          };
          this.removedSourceByReference.set(
            componentNodeAddressKey(reference),
            {
              reference,
              sourcePageId: pageId,
            },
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
      dependentInstances.length > 0 ? { dependentInstances } : undefined,
    );
  }

  private notify(
    pageId: string,
    nodeId: string | undefined,
    componentSetIds: ReadonlySet<string>,
    {
      touched,
      dependentInstances,
    }: {
      /** The one component of `nodeId` that changed. */
      readonly touched?: keyof NodeComponents;
      readonly dependentInstances?: readonly ComponentNodeAddress[];
    } = {},
  ): void {
    if (this.batchDepth === 0) {
      this.publish({
        pageId,
        ...(nodeId === undefined ? {} : { nodeIds: new Set([nodeId]) }),
        ...(nodeId === undefined || touched === undefined
          ? {}
          : { touched: new Map([[nodeId, new Set([touched])]]) }),
        componentSetIds,
        ...(dependentInstances ? { dependentInstances } : {}),
      });
      return;
    }
    let pending = this.pendingChanges.get(pageId);
    if (pending === undefined) {
      pending = {
        allNodes: false,
        nodes: new Map(),
        componentSetIds: new Set(),
        dependentInstances: new Map(),
        hasDependentSnapshot: false,
      };
      this.pendingChanges.set(pageId, pending);
    }
    if (nodeId === undefined) pending.allNodes = true;
    else if (touched === undefined) pending.nodes.set(nodeId, null);
    else {
      const known = pending.nodes.get(nodeId);
      if (known === undefined) pending.nodes.set(nodeId, new Set([touched]));
      else known?.add(touched);
    }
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
    this.batchDepth += 1;
    try {
      publish();
    } finally {
      this.batchDepth -= 1;
      if (this.batchDepth === 0) this.flushChanges();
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
      const touched = new Map<string, ReadonlySet<keyof NodeComponents>>();
      for (const [nodeId, components] of pending.nodes)
        if (components !== null) touched.set(nodeId, components);
      this.publish({
        pageId,
        ...(pending.allNodes ? {} : { nodeIds: new Set(pending.nodes.keys()) }),
        ...(pending.allNodes || touched.size === 0 ? {} : { touched }),
        componentSetIds: pending.componentSetIds,
        ...(pending.hasDependentSnapshot
          ? { dependentInstances: [...pending.dependentInstances.values()] }
          : {}),
      });
    }
  }

  /**
   * Name the instances of a component that went to another page and is there
   * already. Each page publishes its own half of such a move; where the arrival
   * comes first, the instances still show the component that is about to leave,
   * and once it left no reverse lookup by this page leads to them.
   */
  private withMovedInstances(
    change: ComponentIndexChange,
  ): ComponentIndexChange {
    const page = this.pages.get(change.pageId);
    if (page === undefined) return change;
    const moved: ComponentNodeAddress[] = [];
    for (const nodeId of change.componentSetIds) {
      if (page.componentSetIds.has(nodeId)) continue;
      for (const pageId of this.componentSetPages(nodeId))
        for (const address of this.getInstances({ pageId, nodeId }))
          moved.push(address);
    }
    if (moved.length === 0) return change;
    return {
      ...change,
      dependentInstances: uniqueAddresses([
        ...componentIndexChangeInstances(this, change),
        ...moved,
      ]),
    };
  }

  private publish(published: ComponentIndexChange): void {
    const change = this.withMovedInstances(published);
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

  private ensurePage(
    pageId: string,
    graph: SceneGraphLike,
  ): PageComponentIndex {
    const existing = this.pages.get(pageId);
    if (existing) {
      if (existing.graph !== graph) {
        existing.graph = graph;
        existing.complete = false;
      }
      return existing;
    }
    const created: PageComponentIndex = {
      graph,
      complete: false,
      componentSetIds: new Set(),
      componentSetIdByVariantId: new Map(),
      variantIdsByComponentSetId: new Map(),
      layerNodeIdByVariantIdAndPath: new Map(),
      indexedByNodeId: new Map(),
      instanceComponentSetIdByNodeId: new Map(),
      swapRefs: { byNode: new Map(), byValue: new Map() },
      themeRefs: { byNode: new Map(), byValue: new Map() },
    };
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
    graph: SceneGraphLike,
    rootId: string,
  ): void {
    const root = graph.getNode(rootId);
    if (!root) return;
    const page = this.ensurePage(pageId, graph);
    const nodes = [root, ...graph.getDescendants(rootId)];
    this.reindexNodes(page, nodes);
  }

  private reindexNodes(
    page: PageComponentIndex,
    nodes: readonly BaseNode[],
  ): void {
    let reverseDirty = false;
    for (const node of nodes) {
      // A component that stays one keeps its place among the page's components.
      const staysComponent = hasComponent(node, 'componentSet');
      reverseDirty =
        this.untrackNode(page, node.id, staysComponent) || reverseDirty;
    }
    for (const node of nodes) {
      reverseDirty = this.indexNode(page, node) || reverseDirty;
    }
    if (reverseDirty) this.reverseInstancesDirty = true;
  }

  private indexNode(page: PageComponentIndex, node: BaseNode): boolean {
    trackRefs(page.swapRefs, node.id, componentSwapValues(node));
    trackRefs(page.themeRefs, node.id, themeOverrideValues(node));
    const componentSet = hasComponent(node, 'componentSet');
    if (componentSet) page.componentSetIds.add(node.id);

    let variantId: string | undefined;
    let variantComponentSetId: string | undefined;
    if (hasComponent(node, 'componentVariant') && node.parentId !== null) {
      const parent = page.graph.getNode(node.parentId);
      if (parent && hasComponent(parent, 'componentSet')) {
        variantId = node.id;
        variantComponentSetId = parent.id;
        page.componentSetIdByVariantId.set(node.id, parent.id);
        const variantIds = getOrCreate(
          page.variantIdsByComponentSetId,
          parent.id,
          () => new Set(),
        );
        variantIds.add(node.id);
      }
    }

    const layer = hasComponent(node, 'componentLayer')
      ? this.resolveLayer(page.graph, node)
      : undefined;
    if (layer) {
      const byPath = getOrCreate(
        page.layerNodeIdByVariantIdAndPath,
        layer.variantId,
        () => new VariantLayerIndex<string>(),
      );
      byPath.add(layer.pathKey, node.id);
    }

    const instanceComponentSetId = node.components.instance?.componentSetId;
    if (instanceComponentSetId !== undefined) {
      page.instanceComponentSetIdByNodeId.set(node.id, instanceComponentSetId);
    }

    // A node with no component role has nothing to untrack later; most nodes
    // of a cold-loaded page are such nodes, so they keep no entry at all.
    if (
      !componentSet &&
      !variantId &&
      !layer &&
      instanceComponentSetId === undefined
    )
      return false;
    page.indexedByNodeId.set(node.id, {
      componentSet,
      ...(variantId ? { variantId } : {}),
      ...(variantComponentSetId ? { variantComponentSetId } : {}),
      ...(layer ? { layer } : {}),
      ...(instanceComponentSetId ? { instanceComponentSetId } : {}),
    });
    return componentSet || instanceComponentSetId !== undefined;
  }

  private untrackNode(
    page: PageComponentIndex,
    nodeId: string,
    staysComponent = false,
  ): boolean {
    trackRefs(page.swapRefs, nodeId, undefined);
    trackRefs(page.themeRefs, nodeId, undefined);
    const indexed = page.indexedByNodeId.get(nodeId);
    if (!indexed) return false;
    if (indexed.componentSet && !staysComponent)
      page.componentSetIds.delete(nodeId);
    if (indexed.variantId) {
      page.componentSetIdByVariantId.delete(indexed.variantId);
      page.layerNodeIdByVariantIdAndPath.delete(indexed.variantId);
      if (indexed.variantComponentSetId) {
        const variantIds = page.variantIdsByComponentSetId.get(
          indexed.variantComponentSetId,
        );
        variantIds?.delete(indexed.variantId);
        if (variantIds?.size === 0) {
          page.variantIdsByComponentSetId.delete(indexed.variantComponentSetId);
        }
      }
    }
    if (indexed.layer) {
      const byPath = page.layerNodeIdByVariantIdAndPath.get(
        indexed.layer.variantId,
      );
      byPath?.remove(indexed.layer.pathKey, nodeId);
      if (byPath?.size === 0)
        page.layerNodeIdByVariantIdAndPath.delete(indexed.layer.variantId);
    }
    if (indexed.instanceComponentSetId) {
      page.instanceComponentSetIdByNodeId.delete(nodeId);
    }
    page.indexedByNodeId.delete(nodeId);
    return indexed.componentSet || indexed.instanceComponentSetId !== undefined;
  }

  private resolveLayer(
    graph: Pick<SceneGraphLike, 'getNode'>,
    node: BaseNode,
  ): IndexedLayer | undefined {
    const path: string[] = [];
    const visited = new Set<string>();
    let current: BaseNode | undefined = node;
    while (current) {
      if (visited.has(current.id)) return undefined;
      visited.add(current.id);
      if (current.components.componentLayer) {
        path.unshift(current.components.componentLayer.id);
      }
      if (hasComponent(current, 'componentVariant')) {
        const set = current.parentId
          ? graph.getNode(current.parentId)
          : undefined;
        if (!set || !hasComponent(set, 'componentSet')) return undefined;
        return { variantId: current.id, pathKey: layerPathKey(path) };
      }
      current = current.parentId ? graph.getNode(current.parentId) : undefined;
    }
    return undefined;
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

/** Replace what `nodeId` names in `refs` with `values`. */
function trackRefs(
  refs: NodeRefs,
  nodeId: string,
  values: ReadonlySet<string> | undefined,
): void {
  for (const value of refs.byNode.get(nodeId) ?? []) {
    const nodeIds = refs.byValue.get(value);
    nodeIds?.delete(nodeId);
    if (nodeIds?.size === 0) refs.byValue.delete(value);
  }
  refs.byNode.delete(nodeId);
  if (values === undefined) return;
  refs.byNode.set(nodeId, values);
  for (const value of values)
    getOrCreate(refs.byValue, value, () => new Set()).add(nodeId);
}

function uniqueAddresses(
  addresses: readonly ComponentNodeAddress[],
): readonly ComponentNodeAddress[] {
  return [
    ...new Map(
      addresses.map((address) => [componentNodeAddressKey(address), address]),
    ).values(),
  ];
}

function copyRefs(refs: NodeRefs): NodeRefs {
  return {
    byNode: new Map(refs.byNode),
    byValue: new Map(
      [...refs.byValue].map(([value, ids]) => [value, new Set(ids)]),
    ),
  };
}

/** Token Theme ids a node's Theme override names, or an override it carries
 * for a layer's Theme override (any shape: every string in its value). */
function themeOverrideValues(node: BaseNode): ReadonlySet<string> | undefined {
  const { themeOverrides, instanceOverrides } = node.components;
  if (!themeOverrides && !instanceOverrides) return undefined;
  const values = new Set<string>();
  const add = (value: unknown): void => {
    if (typeof value === 'string') values.add(value);
    else if (value !== null && typeof value === 'object')
      for (const entry of Object.values(value)) add(entry);
  };
  add(themeOverrides?.overrides);
  for (const { property, value } of instanceOverrides?.properties ?? [])
    if (
      property.kind === 'component-field' &&
      property.component === 'themeOverrides' &&
      value.kind === 'value'
    )
      add(value.value);
  return values.size > 0 ? values : undefined;
}

/** Set ids this node's own data can put into a nested slot: swap defaults,
 * property values, slot source / property overrides. A value's type lives on a
 * set that may arrive later, so text values stay in (a shared string, a miss). */
function componentSwapValues(node: BaseNode): ReadonlySet<string> | undefined {
  const { componentPropertyDefs, componentProperties, instanceOverrides } =
    node.components;
  if (!componentPropertyDefs && !componentProperties && !instanceOverrides)
    return undefined;
  const values = new Set<string>();
  const add = (value: unknown) => {
    if (typeof value === 'string') values.add(value);
    else if (value !== null && typeof value === 'object')
      for (const entry of Object.values(value))
        if (typeof entry === 'string') values.add(entry);
  };
  for (const definition of componentPropertyDefs?.definitions ?? [])
    if (definition.type === 'instanceSwap') add(definition.defaultValue);
  add(componentProperties?.values);
  for (const { property, value } of instanceOverrides?.properties ?? []) {
    if (value.kind !== 'value' || property.kind !== 'component-field') continue;
    if (
      property.component === 'componentProperties' ||
      (property.component === 'instance' &&
        property.path[0] === 'componentSetId')
    )
      add(value.value);
  }
  return values.size > 0 ? values : undefined;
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
  graph: Pick<SceneGraphLike, 'getNode'>,
  node: BaseNode | undefined,
): Set<string> {
  const result = new Set<string>();
  if (node === undefined) return result;
  if (hasComponent(node, 'componentSet')) result.add(node.id);
  addEnclosingComponentSet(graph, node.parentId, result);
  return result;
}

function addEnclosingComponentSet(
  graph: Pick<SceneGraphLike, 'getNode'>,
  parentId: string | null,
  result: Set<string>,
): void {
  let current = parentId === null ? undefined : graph.getNode(parentId);
  if (current === undefined) return;
  const visited = new Set<string>();
  while (current !== undefined) {
    if (visited.has(current.id)) return;
    visited.add(current.id);
    if (hasComponent(current, 'componentSet')) {
      result.add(current.id);
      return;
    }
    current =
      current.parentId === null ? undefined : graph.getNode(current.parentId);
  }
}

function layerPathKey(path: readonly string[]): string {
  return JSON.stringify(path);
}

function getOrCreate<Key, Value>(
  map: Map<Key, Value>,
  key: Key,
  create: () => Value,
): Value {
  const existing = map.get(key);
  if (existing !== undefined) return existing;
  const value = create();
  map.set(key, value);
  return value;
}
