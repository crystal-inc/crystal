import { createCacheScope } from '@repo/shared';
import { hasComponent, type BaseNode } from '@repo/engine/nodes';
import {
  nodeSceneTarget,
  InstanceLayerKeyPath,
  resolveEffectiveInstanceRoot,
  resolveInstanceTreeResult,
  sceneTargetKey,
  type ComponentIndexChange,
  type ComponentIndexReader,
  type ComponentNodeAddress,
  type KeyedResolvedInstanceTree,
  type ResolvedInstanceLayerTarget,
  type SceneGraph,
  type SceneGraphLike,
  type SceneTarget,
  type SceneTargetKey,
} from '@repo/engine/scene';

export interface LayerTreeItem {
  readonly target: SceneTarget;
  readonly key: SceneTargetKey;
  readonly node: BaseNode;
  readonly depth: number;
  readonly hasChildren: boolean;
  readonly draggable: boolean;
}

/** The graph reads a Layers view needs, plus the batch signals it follows. */
export type LayerTreeGraph = SceneGraphLike &
  Pick<
    SceneGraph,
    'subscribeAll' | 'getNonPositionVersion' | 'hasCompleteShadowProjection'
  >;

/** Work done by the latest `project` call; reused slices cost nothing here. */
export interface LayerTreeProjectionStats {
  readonly rowsProjected: number;
  readonly instancesResolved: number;
  readonly slicesBuilt: number;
}

export interface BuildMatchingLayerTreeProjectionInput {
  readonly pageId: string;
  readonly graph: SceneGraphLike;
  readonly components: ComponentIndexReader;
  readonly rootIds: readonly string[];
  readonly matches: ReadonlySet<string>;
}

/**
 * Branches a Layers view leaves out: a hidden branch drops its whole subtree;
 * a supporting section drops only its own row, its children taking its depth.
 */
export interface LayerTreeBranchFilter {
  readonly hiddenBranches: ReadonlySet<string>;
  readonly supportingSections: ReadonlySet<string>;
}

/** The live component-index capability the projector follows. */
export interface LayerTreeComponentSource {
  subscribeComponentIndex(
    listener: (change: ComponentIndexChange) => void,
  ): () => void;
  affectedInstances(
    change: ComponentIndexChange,
  ): readonly ComponentNodeAddress[];
  getRevision(): number;
}

type LogicalChildren = ReadonlyMap<
  number,
  readonly ResolvedInstanceLayerTarget[]
>;

interface LogicalPending {
  readonly layer: ResolvedInstanceLayerTarget;
  readonly depth: number;
  readonly path: InstanceLayerKeyPath;
}

/** One node's own rows (its row, then an instance's logical rows) and its
 *  visible child slices; rows are stored once and flattened per projection. */
interface Slice {
  readonly node: BaseNode;
  readonly parentId: string | null;
  readonly childIds: readonly string[] | null;
  readonly depth: number;
  readonly head: readonly LayerTreeItem[];
  readonly children: readonly Slice[];
}

interface InstanceProjection {
  readonly node: BaseNode;
  readonly tree: KeyedResolvedInstanceTree | undefined;
  readonly groups: LogicalChildren;
}

interface Frame {
  readonly node: BaseNode;
  readonly depth: number;
  /** Depth of the child rows: one deeper, or the same for a supporting section. */
  readonly childDepth: number;
  readonly childIds: readonly string[] | null;
  /** Children to visit, in emission (reverse authored) order. */
  readonly children: readonly BaseNode[];
  readonly head: readonly LayerTreeItem[];
  readonly slices: Slice[];
  next: number;
}

function groupLogicalChildren(
  layers: readonly ResolvedInstanceLayerTarget[],
): LogicalChildren {
  const groups = new Map<number, ResolvedInstanceLayerTarget[]>();
  for (const layer of layers) {
    const parentKey = layer.occurrenceParentKey;
    const children = groups.get(parentKey);
    if (children) children.push(layer);
    else groups.set(parentKey, [layer]);
  }
  return groups;
}

/** Pre-order flatten of a slice tree; iterative so depth cannot exhaust the stack. */
function flatten(target: LayerTreeItem[], root: Slice): void {
  const stack: Slice[] = [root];
  while (stack.length > 0) {
    const slice = stack.pop()!;
    for (const row of slice.head) target.push(row);
    for (let i = slice.children.length - 1; i >= 0; i--)
      stack.push(slice.children[i]!);
  }
}

/**
 * Projects the authored graph and on-demand instance trees into one Layers
 * list, retaining each node's subtree slice so a batch re-projects only the
 * changed nodes and their ancestors. Logical instance rows keep exact
 * SceneTarget identity and never enter the physical graph or drag model.
 */
export class LayerTreeProjector {
  // Owner: one Layers view of (graph, page). Valid until a node or descendant
  // is invalidated, a collapse key it emitted toggles, or the view
  // disconnects; capacity is bounded by the rows emitted since the last clear.
  private readonly scope = createCacheScope();
  private readonly slices = this.scope.map<string, Slice>();
  private readonly instances = this.scope.map<string, InstanceProjection>();
  /** Emitted row key → node whose slice depends on that key's collapse state. */
  private readonly rowOwners = this.scope.map<SceneTargetKey, string>();
  private readonly projected = this.scope.slot<{
    readonly collapsedKeys: ReadonlySet<SceneTargetKey>;
    readonly graphVersion: number;
    readonly componentRevision: number;
  } | null>(null);
  private revision = 0;
  private rowsProjected = 0;
  private instancesResolved = 0;
  private slicesBuilt = 0;
  private collapsedKeys: ReadonlySet<SceneTargetKey> = new Set();
  private collapsedLengths: Set<number> | undefined;
  private branchFilter: LayerTreeBranchFilter | undefined;

  private readonly pageId: string;
  private readonly graph: LayerTreeGraph;
  private readonly components: ComponentIndexReader &
    Partial<Pick<LayerTreeComponentSource, 'getRevision'>>;

  constructor(
    pageId: string,
    graph: LayerTreeGraph,
    components: ComponentIndexReader &
      Partial<Pick<LayerTreeComponentSource, 'getRevision'>>,
  ) {
    this.pageId = pageId;
    this.graph = graph;
    this.components = components;
  }

  /** Changes whenever a later projection may differ from the last one. */
  readonly getRevision = (): number => this.revision;

  get stats(): LayerTreeProjectionStats {
    return {
      rowsProjected: this.rowsProjected,
      instancesResolved: this.instancesResolved,
      slicesBuilt: this.slicesBuilt,
    };
  }

  /** Row and child references held by cached slices (diagnostics, tests). */
  retainedReferences(): number {
    let count = 0;
    for (const slice of this.slices.values())
      count += slice.head.length + slice.children.length;
    return count;
  }

  /**
   * Follow graph batches and component-source changes. Position-only batches
   * change no row, so they keep every slice. Disconnecting drops the cache:
   * nothing tracks changes while detached.
   */
  connect(
    components: LayerTreeComponentSource,
    notify: () => void,
  ): () => void {
    const previous = this.projected.current;
    if (
      previous &&
      (previous.graphVersion !== this.graph.getVersion() ||
        previous.componentRevision !== components.getRevision())
    )
      this.invalidateAll();
    let nonPositionVersion = this.graph.getNonPositionVersion();
    const stopGraph = this.graph.subscribeAll((dirtyIds: ReadonlySet<string>) => {
      const complete = this.graph.hasCompleteShadowProjection();
      const next = this.graph.getNonPositionVersion();
      if (complete && next === nonPositionVersion) return;
      nonPositionVersion = next;
      if (complete) this.invalidateNodes(dirtyIds);
      else this.invalidateAll();
      notify();
    });
    const stopIndex = components.subscribeComponentIndex((change) => {
      const ids: string[] = [];
      for (const address of components.affectedInstances(change))
        if (address.pageId === this.pageId) ids.push(address.nodeId);
      if (ids.length === 0) return;
      this.invalidateNodes(ids);
      notify();
    });
    return () => {
      stopGraph();
      stopIndex();
      this.invalidateAll();
    };
  }

  invalidateAll(): void {
    this.scope.clear();
    this.revision++;
  }

  /** Drop the slices of `nodeIds`, their old and current ancestors, and
   *  their resolved instance trees. */
  invalidateNodes(nodeIds: Iterable<string>): void {
    const visited = new Set<string>();
    for (const id of nodeIds) {
      this.instances.delete(id);
      this.dropWithAncestors(id, visited);
    }
    this.revision++;
  }

  project(
    rootIds: readonly string[],
    collapsedKeys: ReadonlySet<SceneTargetKey>,
    branchFilter?: LayerTreeBranchFilter,
  ): LayerTreeItem[] {
    // Every cached slice was shaped by the filter it was built under.
    if (
      branchFilter?.hiddenBranches !== this.branchFilter?.hiddenBranches ||
      branchFilter?.supportingSections !== this.branchFilter?.supportingSections
    )
      this.scope.clear();
    this.branchFilter = branchFilter;
    this.applyCollapseChanges(collapsedKeys);
    this.collapsedKeys = collapsedKeys;
    this.collapsedLengths = undefined;
    this.rowsProjected = 0;
    this.instancesResolved = 0;
    this.slicesBuilt = 0;
    const result: LayerTreeItem[] = [];
    // Topmost layer first: roots and siblings are listed in reverse order.
    for (let i = rootIds.length - 1; i >= 0; i--) {
      if (branchFilter?.hiddenBranches.has(rootIds[i]!)) continue;
      const root = this.graph.getNode(rootIds[i]!);
      if (root) flatten(result, this.slice(root, 0));
    }
    // Rows that left the tree keep owner entries; rebuild once they dominate.
    if (this.rowOwners.size > 4 * result.length + 4096) this.scope.clear();
    this.projected.current = {
      collapsedKeys,
      graphVersion: this.graph.getVersion(),
      componentRevision: this.components.getRevision?.() ?? 0,
    };
    return result;
  }

  dispose(): void {
    this.scope.dispose();
  }

  private dropWithAncestors(start: string, visited: Set<string>): void {
    this.dropCachedChain(start);
    // The current parents gain or lose this node's rows too.
    let id = this.graph.getNode(start)?.parentId ?? null;
    while (id !== null && !visited.has(id)) {
      visited.add(id);
      this.dropCachedChain(id);
      id = this.graph.getNode(id)?.parentId ?? null;
    }
  }

  /** Every cached ancestor slice references this one, so those go with it;
   *  an absent slice has no cached ancestors left. */
  private dropCachedChain(start: string): void {
    let id: string | null = start;
    while (id !== null) {
      const slice = this.slices.get(id);
      if (!slice) return;
      this.slices.delete(id);
      id = slice.parentId;
    }
  }

  private applyCollapseChanges(next: ReadonlySet<SceneTargetKey>): void {
    const previous = this.projected.current?.collapsedKeys;
    if (!previous || previous === next) return;
    const visited = new Set<string>();
    const toggle = (key: SceneTargetKey) => {
      const owner = this.rowOwners.get(key);
      // A key no slice ever emitted cannot have shaped a cached slice.
      if (owner !== undefined) this.dropWithAncestors(owner, visited);
    };
    for (const key of next) if (!previous.has(key)) toggle(key);
    for (const key of previous) if (!next.has(key)) toggle(key);
  }

  private isCollapsed(key: SceneTargetKey, logical: boolean): boolean {
    // Hashing every complete key in a deep chain would reread each prefix.
    // Most row keys cannot match a collapsed key even by string length.
    if (logical) {
      this.collapsedLengths ??= new Set(
        Array.from(this.collapsedKeys, (key) => key.length),
      );
      if (!this.collapsedLengths.has(key.length)) return false;
    }
    return this.collapsedKeys.has(key);
  }

  private reusable(node: BaseNode, depth: number): Slice | undefined {
    const slice = this.slices.get(node.id);
    return slice &&
      slice.node === node &&
      slice.depth === depth &&
      slice.parentId === node.parentId &&
      slice.childIds === this.childIdsOf(node)
      ? slice
      : undefined;
  }

  private childIdsOf(node: BaseNode): readonly string[] | null {
    return hasComponent(node, 'children')
      ? this.graph.getChildIds(node.id)
      : null;
  }

  /** Iterative post-order, so a deep authored hierarchy cannot exhaust the stack. */
  private slice(root: BaseNode, depth: number): Slice {
    const cached = this.reusable(root, depth);
    if (cached) return cached;
    const stack: Frame[] = [this.open(root, depth)];
    for (;;) {
      const frame = stack[stack.length - 1]!;
      if (frame.next < frame.children.length) {
        const child = frame.children[frame.next++]!;
        const reused = this.reusable(child, frame.childDepth);
        if (reused) frame.slices.push(reused);
        else stack.push(this.open(child, frame.childDepth));
        continue;
      }
      stack.pop();
      this.slicesBuilt++;
      const slice: Slice = {
        node: frame.node,
        parentId: frame.node.parentId,
        childIds: frame.childIds,
        depth: frame.depth,
        head: frame.head,
        children: frame.slices,
      };
      this.slices.set(frame.node.id, slice);
      if (stack.length === 0) return slice;
      stack[stack.length - 1]!.slices.push(slice);
    }
  }

  private open(node: BaseNode, depth: number): Frame {
    const target = nodeSceneTarget(node.id);
    const key = sceneTargetKey(target);
    const childIds = this.childIdsOf(node);
    const head: LayerTreeItem[] = [];
    let children: BaseNode[] = [];
    const hidden = this.branchFilter?.hiddenBranches;
    if (this.branchFilter?.supportingSections.has(node.id)) {
      // A supporting section emits no row; its children take its place.
      for (const id of childIds ?? []) {
        if (hidden?.has(id)) continue;
        const child = this.graph.getNode(id);
        if (child) children.push(child);
      }
      return {
        node,
        depth,
        childDepth: depth,
        childIds,
        children: children.reverse(),
        head,
        slices: [],
        next: 0,
      };
    }
    const collapsed = this.isCollapsed(key, false);
    if (hasComponent(node, 'instance')) {
      const instance = this.instance(node);
      const projectedNode = instance.tree?.root.node ?? node;
      const hasChildren = !!instance.tree?.layers.length;
      head.push(this.row(target, key, projectedNode, depth, hasChildren));
      if (!collapsed && instance.tree)
        this.logicalRows(head, node.id, instance.groups, depth + 1);
    } else {
      for (const id of childIds ?? []) {
        if (hidden?.has(id)) continue;
        const child = this.graph.getNode(id);
        if (child) children.push(child);
      }
      head.push(this.row(target, key, node, depth, children.length > 0));
      children = collapsed ? [] : children.reverse();
    }
    this.rowOwners.set(key, node.id);
    return {
      node,
      depth,
      childDepth: depth + 1,
      childIds,
      children,
      head,
      slices: [],
      next: 0,
    };
  }

  private instance(node: BaseNode): InstanceProjection {
    const cached = this.instances.get(node.id);
    if (cached?.node === node) return cached;
    this.instancesResolved++;
    const resolution = resolveInstanceTreeResult({
      pageId: this.pageId,
      graph: this.graph,
      components: this.components,
      instanceId: node.id,
    });
    const tree =
      resolution.status === 'resolved' ? resolution.tree : undefined;
    const projection: InstanceProjection = {
      node,
      tree,
      groups: groupLogicalChildren(tree?.layers ?? []),
    };
    this.instances.set(node.id, projection);
    return projection;
  }

  private logicalRows(
    rows: LayerTreeItem[],
    instanceId: string,
    groups: LogicalChildren,
    depth: number,
  ): void {
    const stack: LogicalPending[] = [];
    const push = (occurrenceKey: number, path: InstanceLayerKeyPath, at: number) => {
      for (const layer of groups.get(occurrenceKey) ?? []) {
        // The engine emits an occurrence only for a source with a logical layer id.
        stack.push({
          layer,
          depth: at,
          path: path.child(layer.sourceNode.components.componentLayer!.id),
        });
      }
    };
    push(0, InstanceLayerKeyPath.root(instanceId), depth);
    while (stack.length > 0) {
      const { layer, depth: at, path } = stack.pop()!;
      const key = path.key;
      const hasChildren = groups.has(layer.occurrenceKey);
      rows.push(this.row(layer.target, key, layer.node, at, hasChildren));
      this.rowOwners.set(key, instanceId);
      if (hasChildren && !this.isCollapsed(key, true))
        push(layer.occurrenceKey, path, at + 1);
    }
  }

  private row(
    target: SceneTarget,
    key: SceneTargetKey,
    node: BaseNode,
    depth: number,
    hasChildren: boolean,
  ): LayerTreeItem {
    this.rowsProjected++;
    return {
      target,
      key,
      node,
      depth,
      hasChildren,
      draggable: target.kind === 'node',
    };
  }
}

/** Matching authored nodes keep their tree order, including inside collapsed branches. */
export function buildMatchingLayerTreeProjection({
  pageId,
  graph,
  components,
  rootIds,
  matches,
}: BuildMatchingLayerTreeProjectionInput): LayerTreeItem[] {
  if (matches.size === 0) return [];
  const branches = new Set(matches);
  for (const id of matches) {
    let parentId = graph.getNode(id)?.parentId;
    while (parentId && !branches.has(parentId)) {
      branches.add(parentId);
      parentId = graph.getNode(parentId)?.parentId;
    }
  }

  const result: LayerTreeItem[] = [];
  const stack = rootIds.filter((id) => branches.has(id));
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (matches.has(id)) {
      const node = graph.getNode(id);
      if (node) {
        const target = nodeSceneTarget(id);
        result.push({
          target,
          key: sceneTargetKey(target),
          node: hasComponent(node, 'instance')
            ? resolveEffectiveInstanceRoot({
                pageId,
                components,
                rootInstance: node,
              }).node
            : node,
          depth: 0,
          hasChildren: false,
          draggable: false,
        });
      }
    }
    for (const childId of graph.getChildIds(id)) {
      if (branches.has(childId)) stack.push(childId);
    }
  }
  return result;
}
