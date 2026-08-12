import type { BaseNode } from '@repo/engine/nodes';
import { hasComponent } from '@repo/engine/nodes';
import type {
  ComponentIndexReader,
  ComponentLayerAddress,
  ComponentNodeAddress,
  ComponentVariantAddress,
  NodeLifecycleHooks,
  SceneGraph,
} from '@repo/engine/scene';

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
  graph: SceneGraph;
  readonly componentSetIds: Set<string>;
  readonly componentSetIdByVariantId: Map<string, string>;
  readonly variantIdsByComponentSetId: Map<string, Set<string>>;
  readonly layerNodeIdByVariantIdAndPath: Map<string, Map<string, string>>;
  readonly indexedByNodeId: Map<string, IndexedNode>;
  readonly instanceComponentSetIdByNodeId: Map<string, string>;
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
export class ComponentRegistry implements ComponentIndexReader {
  private readonly pages = new Map<string, PageComponentIndex>();
  private readonly reverseInstances = new Map<
    string,
    Map<string, Map<string, Set<string>>>
  >();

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
    for (const id of ids) {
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
      onNodeAdded: (node) => {
        this.reindexSubtree(pageId, getGraph(), node.id);
      },
      onNodeRemoved: (nodeId) => {
        const page = this.pages.get(pageId);
        if (page && this.untrackNode(page, nodeId)) {
          this.rebuildReverseInstances();
        }
      },
      onComponentChanged: (nodeId, componentKey) => {
        if (
          componentKey !== 'componentSet' &&
          componentKey !== 'componentVariant' &&
          componentKey !== 'componentLayer' &&
          componentKey !== 'instance'
        ) {
          return;
        }
        this.reindexSubtree(pageId, getGraph(), nodeId);
      },
      onNodeReparented: (nodeId) => {
        this.reindexSubtree(pageId, getGraph(), nodeId);
      },
    };
  }

  /** Replace one page's complete index from its hydrated graph. */
  rebuildPage(pageId: string, graph: SceneGraph): void {
    this.pages.delete(pageId);
    const page = this.ensurePage(pageId, graph);
    for (const node of graph.getAllNodes().values()) this.indexNode(page, node);
    this.rebuildReverseInstances();
  }

  /** Replace every page index in one clear-first hydration pass. */
  rebuildPages(
    pages: Iterable<{ readonly pageId: string; readonly graph: SceneGraph }>,
  ): void {
    this.pages.clear();
    this.reverseInstances.clear();
    for (const { pageId, graph } of pages) {
      const page = this.ensurePage(pageId, graph);
      for (const node of graph.getAllNodes().values())
        this.indexNode(page, node);
    }
    this.rebuildReverseInstances();
  }

  removePage(pageId: string): void {
    this.pages.delete(pageId);
    this.rebuildReverseInstances();
  }

  private ensurePage(pageId: string, graph: SceneGraph): PageComponentIndex {
    const existing = this.pages.get(pageId);
    if (existing) {
      existing.graph = graph;
      return existing;
    }
    const created: PageComponentIndex = {
      graph,
      componentSetIds: new Set(),
      componentSetIdByVariantId: new Map(),
      variantIdsByComponentSetId: new Map(),
      layerNodeIdByVariantIdAndPath: new Map(),
      indexedByNodeId: new Map(),
      instanceComponentSetIdByNodeId: new Map(),
    };
    this.pages.set(pageId, created);
    return created;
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
    let reverseDirty = false;
    for (const node of nodes) {
      reverseDirty = this.untrackNode(page, node.id) || reverseDirty;
    }
    for (const node of nodes) {
      reverseDirty = this.indexNode(page, node) || reverseDirty;
    }
    if (reverseDirty) this.rebuildReverseInstances();
  }

  private indexNode(page: PageComponentIndex, node: BaseNode): boolean {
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
        () => new Map(),
      );
      byPath.set(layer.pathKey, node.id);
    }

    const instanceComponentSetId = node.components.instance?.componentSetId;
    if (instanceComponentSetId !== undefined) {
      page.instanceComponentSetIdByNodeId.set(node.id, instanceComponentSetId);
    }

    page.indexedByNodeId.set(node.id, {
      componentSet,
      ...(variantId ? { variantId } : {}),
      ...(variantComponentSetId ? { variantComponentSetId } : {}),
      ...(layer ? { layer } : {}),
      ...(instanceComponentSetId ? { instanceComponentSetId } : {}),
    });
    return componentSet || instanceComponentSetId !== undefined;
  }

  private untrackNode(page: PageComponentIndex, nodeId: string): boolean {
    const indexed = page.indexedByNodeId.get(nodeId);
    if (!indexed) return false;
    if (indexed.componentSet) page.componentSetIds.delete(nodeId);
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
      if (byPath?.get(indexed.layer.pathKey) === nodeId) {
        byPath.delete(indexed.layer.pathKey);
        if (byPath.size === 0) {
          page.layerNodeIdByVariantIdAndPath.delete(indexed.layer.variantId);
        }
      }
    }
    if (indexed.instanceComponentSetId) {
      page.instanceComponentSetIdByNodeId.delete(nodeId);
    }
    page.indexedByNodeId.delete(nodeId);
    return indexed.componentSet || indexed.instanceComponentSetId !== undefined;
  }

  private resolveLayer(
    graph: SceneGraph,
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
        const sourcePages = setPagesById.get(componentSetId) ?? [];
        const sourcePageId = sourcePages.includes(instancePageId)
          ? instancePageId
          : sourcePages.length === 1
            ? sourcePages[0]
            : undefined;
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
