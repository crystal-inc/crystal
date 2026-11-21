import type { ResolvedInstanceLayerTarget } from './resolvedInstanceTree';
import type { ResolvedSceneTarget } from './resolveSceneTarget';
import type { SceneTarget } from './targets';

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

      const segment = layer.sourceNode.components.componentLayer!.id;
      const edge = this.edgeKey(layer.occurrenceParentKey, segment);
      if (!this.byEdge.has(edge)) this.byEdge.set(edge, layer);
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
}
