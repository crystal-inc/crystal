import type { ResolvedInstanceLayerTarget } from './resolvedInstanceTree';
import type { ResolvedSceneTarget } from './resolveSceneTarget';
import type { SceneTarget } from './targets';

interface SharedLayer {
  readonly first: ResolvedInstanceLayerTarget;
  readonly occurrences: ResolvedInstanceLayerTarget[];
  readonly children: ResolvedInstanceLayerTarget[];
}

/** Navigation within one projected instance. Index each edge once, without expanding path prefixes. */
export class InstanceTreeHierarchy {
  private readonly root: ResolvedSceneTarget;
  private readonly byEdge = new Map<string, ResolvedInstanceLayerTarget>();
  private readonly parents = new Map<
    ResolvedSceneTarget,
    ResolvedSceneTarget
  >();
  private readonly children = new Map<
    ResolvedSceneTarget,
    ResolvedInstanceLayerTarget[]
  >();
  /** Allocated only if separate occurrences share a complete logical path. */
  private shared?: Map<ResolvedSceneTarget, SharedLayer>;

  constructor(
    root: ResolvedSceneTarget,
    layers: readonly ResolvedInstanceLayerTarget[],
  ) {
    this.root = root;
    const byKey = new Map<number, ResolvedSceneTarget>([[0, root]]);
    for (const layer of layers) {
      const parent = byKey.get(layer.occurrenceParentKey)!;
      byKey.set(layer.occurrenceKey, layer);
      this.parents.set(layer, parent);
      const siblings = this.children.get(parent);
      if (siblings) siblings.push(layer);
      else this.children.set(parent, [layer]);

      const sharedParent = this.shared?.get(parent);
      sharedParent?.children.push(layer);
      const segment = layer.sourceNode.components.componentLayer!.id;
      const parentPrefix =
        sharedParent?.first.occurrenceKey ?? layer.occurrenceParentKey;
      const edge = this.edgeKey(parentPrefix, segment);
      const first = this.byEdge.get(edge);
      if (first) {
        // Moving a frame between variants can bring two copies of the same logical
        // layer together. Their children receive the same overrides in paint order.
        const shared = (this.shared ??= new Map());
        let group = shared.get(first);
        if (!group) {
          group = {
            first,
            occurrences: [first],
            children: [...this.childrenOf(first)],
          };
          shared.set(first, group);
        }
        group.occurrences.push(layer);
        shared.set(layer, group);
      } else {
        this.byEdge.set(edge, layer);
      }
    }
  }

  private edgeKey(parentKey: number, segment: string): string {
    return parentKey + ':' + segment;
  }

  find(target: SceneTarget): ResolvedSceneTarget | undefined {
    const root = this.root;
    if (target.kind === 'node')
      return target.nodeId === root.node.id ? root : undefined;
    if (target.instanceId !== root.node.id) return undefined;
    let key = 0;
    let layer: ResolvedInstanceLayerTarget | undefined;
    for (const segment of target.layerPath) {
      layer = this.byEdge.get(this.edgeKey(key, segment));
      if (!layer) return undefined;
      key = layer.occurrenceKey;
    }
    return layer;
  }

  parentOf(layer: ResolvedSceneTarget): ResolvedSceneTarget | undefined {
    return this.parents.get(layer);
  }

  childrenOf(
    layer: ResolvedSceneTarget,
  ): readonly ResolvedInstanceLayerTarget[] {
    return this.children.get(layer) ?? [];
  }

  /** The first occurrence of this complete path, as returned by find. */
  logicalLayer(layer: ResolvedSceneTarget): ResolvedSceneTarget {
    return this.shared?.get(layer)?.first ?? layer;
  }

  logicalParentOf(layer: ResolvedSceneTarget): ResolvedSceneTarget | undefined {
    const parent = this.parents.get(layer);
    return parent && this.logicalLayer(parent);
  }

  /** An edit addresses every occurrence of this path. Each must be visible
   * and unlocked through its own ancestry up to the instance root. */
  isVisibleAndUnlocked(layer: ResolvedSceneTarget): boolean {
    const shared = this.shared?.get(layer);
    if (!shared) return this.branchAllowsEdit(layer);
    const checked = new Set<ResolvedSceneTarget>();
    return shared.occurrences.every((copy) =>
      this.branchAllowsEdit(copy, checked),
    );
  }

  private branchAllowsEdit(
    layer: ResolvedSceneTarget,
    checked?: Set<ResolvedSceneTarget>,
  ): boolean {
    for (
      let current: ResolvedSceneTarget | undefined = layer;
      current;
      current = this.parents.get(current)
    ) {
      if (checked?.has(current)) break;
      const appearance = current.node.components.appearance;
      if (!appearance.visible || appearance.locked) return false;
      checked?.add(current);
    }
    return true;
  }

  /** Direct children addressed by this logical target, across all its occurrences. */
  logicalChildrenOf(
    layer: ResolvedSceneTarget,
  ): readonly ResolvedInstanceLayerTarget[] {
    return this.shared?.get(layer)?.children ?? this.childrenOf(layer);
  }
}
