import { hasComponent, type BaseNode } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';

type PageComponentGraph = Pick<
  SceneGraphLike,
  'getNode' | 'getChildIds' | 'getChildren' | 'getDescendants' | 'getAllNodes'
>;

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

/** Owns one page's component roles and the records needed to remove them.
 * Ordinary nodes publish changes through the registry but need no role record.
 */
export class PageComponentIndex {
  complete = false;
  readonly componentSetIds = new Set<string>();
  readonly componentSetIdByVariantId = new Map<string, string>();
  readonly variantIdsByComponentSetId = new Map<string, Set<string>>();
  readonly layerNodeIdByVariantIdAndPath = new Map<
    string,
    Map<string, string>
  >();
  readonly instanceComponentSetIdByNodeId = new Map<string, string>();
  private readonly indexedByNodeId = new Map<string, IndexedNode>();

  declare graph: PageComponentGraph;

  constructor(graph: PageComponentGraph) {
    this.graph = graph;
  }

  /** Detached read qualification for the caller-owned scene snapshot. Live
   * cleanup records and hook state do not belong to this immutable reader. */
  captureReader(graph: PageComponentGraph): PageComponentIndex {
    const captured = new PageComponentIndex(graph);
    captured.complete = this.complete;
    for (const id of this.componentSetIds) captured.componentSetIds.add(id);
    for (const [id, setId] of this.componentSetIdByVariantId)
      captured.componentSetIdByVariantId.set(id, setId);
    for (const [id, variants] of this.variantIdsByComponentSetId)
      captured.variantIdsByComponentSetId.set(id, new Set(variants));
    for (const [id, layers] of this.layerNodeIdByVariantIdAndPath)
      captured.layerNodeIdByVariantIdAndPath.set(id, new Map(layers));
    for (const [id, setId] of this.instanceComponentSetIdByNodeId)
      captured.instanceComponentSetIdByNodeId.set(id, setId);
    return captured;
  }

  getIndexedNode(nodeId: string): IndexedNode | undefined {
    return this.indexedByNodeId.get(nodeId);
  }

  /** Remove every old role before adding any new role, preserving path moves. */
  reindexNodes(nodes: readonly BaseNode[]): boolean {
    let reverseDirty = false;
    for (const node of nodes) {
      reverseDirty = this.untrackNode(node.id) || reverseDirty;
    }
    for (const node of nodes) {
      reverseDirty = this.indexNode(node) || reverseDirty;
    }
    return reverseDirty;
  }

  indexNode(node: BaseNode): boolean {
    const componentSet = hasComponent(node, 'componentSet');
    if (componentSet) this.componentSetIds.add(node.id);

    let variantId: string | undefined;
    let variantComponentSetId: string | undefined;
    if (hasComponent(node, 'componentVariant') && node.parentId !== null) {
      const parent = this.graph.getNode(node.parentId);
      if (parent && hasComponent(parent, 'componentSet')) {
        variantId = node.id;
        variantComponentSetId = parent.id;
        this.componentSetIdByVariantId.set(node.id, parent.id);
        const variantIds = getOrCreate(
          this.variantIdsByComponentSetId,
          parent.id,
          () => new Set(),
        );
        variantIds.add(node.id);
      }
    }

    const layer = hasComponent(node, 'componentLayer')
      ? this.resolveLayer(this.graph, node)
      : undefined;
    if (layer) {
      const byPath = getOrCreate(
        this.layerNodeIdByVariantIdAndPath,
        layer.variantId,
        () => new Map(),
      );
      byPath.set(layer.pathKey, node.id);
    }

    const instanceComponentSetId = node.components.instance?.componentSetId;
    if (instanceComponentSetId !== undefined) {
      this.instanceComponentSetIdByNodeId.set(node.id, instanceComponentSetId);
    }

    // Read the id even when no cleanup record is needed: raw nodes may expose
    // observable getters. Ordinary nodes have no component role to untrack.
    const indexedNodeId = node.id;
    if (
      componentSet ||
      variantId ||
      variantComponentSetId ||
      layer ||
      instanceComponentSetId
    ) {
      this.indexedByNodeId.set(indexedNodeId, {
        componentSet,
        ...(variantId ? { variantId } : {}),
        ...(variantComponentSetId ? { variantComponentSetId } : {}),
        ...(layer ? { layer } : {}),
        ...(instanceComponentSetId ? { instanceComponentSetId } : {}),
      });
    }
    return componentSet || instanceComponentSetId !== undefined;
  }

  untrackNode(nodeId: string): boolean {
    const indexed = this.indexedByNodeId.get(nodeId);
    if (!indexed) return false;
    if (indexed.componentSet) this.componentSetIds.delete(nodeId);
    if (indexed.variantId) {
      this.componentSetIdByVariantId.delete(indexed.variantId);
      this.layerNodeIdByVariantIdAndPath.delete(indexed.variantId);
      if (indexed.variantComponentSetId) {
        const variantIds = this.variantIdsByComponentSetId.get(
          indexed.variantComponentSetId,
        );
        variantIds?.delete(indexed.variantId);
        if (variantIds?.size === 0) {
          this.variantIdsByComponentSetId.delete(indexed.variantComponentSetId);
        }
      }
    }
    if (indexed.layer) {
      const byPath = this.layerNodeIdByVariantIdAndPath.get(
        indexed.layer.variantId,
      );
      if (byPath?.get(indexed.layer.pathKey) === nodeId) {
        byPath.delete(indexed.layer.pathKey);
        if (byPath.size === 0) {
          this.layerNodeIdByVariantIdAndPath.delete(indexed.layer.variantId);
        }
      }
    }
    if (indexed.instanceComponentSetId) {
      this.instanceComponentSetIdByNodeId.delete(nodeId);
    }
    this.indexedByNodeId.delete(nodeId);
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
        path.push(current.components.componentLayer.id);
      }
      if (hasComponent(current, 'componentVariant')) {
        const set = current.parentId
          ? graph.getNode(current.parentId)
          : undefined;
        if (!set || !hasComponent(set, 'componentSet')) return undefined;
        return { variantId: current.id, pathKey: layerPathKey(path.reverse()) };
      }
      current = current.parentId ? graph.getNode(current.parentId) : undefined;
    }
    return undefined;
  }
}

export function layerPathKey(path: readonly string[]): string {
  return JSON.stringify(path);
}

export function getOrCreate<Key, Value>(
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
