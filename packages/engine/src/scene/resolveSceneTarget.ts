import { nodeWorldAffine, type Affine2D } from '../geometry';
import { hasComponent } from '../nodes/guards';
import type { BaseNode } from '../nodes/types';
import type { ComponentIndexReader } from './ComponentIndexReader';
import type { ComponentLayerPath } from './componentIdentity';
import {
  resolveInstanceTree,
  type InstanceTreeProjection,
  type ResolveInstanceTreeInput,
  type ResolvedClipRegion,
} from './resolvedInstanceTree';
import type { SceneGraphLike } from './SceneGraphLike';
import type { SceneTarget } from './targets';
import { instanceTextRangeReference } from './instanceOverrideStorage';

/** What the layer shows before the overrides of the instance it is edited
 * through: the component's layer, as the instances inside it left it. */
export function inheritedNodeOf(resolved: ResolvedSceneTarget): BaseNode {
  return resolved.inheritedNode ?? resolved.sourceNode;
}

/** Stable text-content baseline for range anchors, including instance content overrides. */
export function textRangeReferenceForTarget(
  resolved: ResolvedSceneTarget,
  overrides = resolved.rootInstance?.components.instanceOverrides?.properties,
) {
  return resolved.rootInstance === undefined
    ? resolved.sourceNode.components.text?.doc
    : instanceTextRangeReference(
        inheritedNodeOf(resolved),
        resolved.layerPath,
        overrides ?? [],
      );
}

export interface ResolveSceneTargetInput {
  readonly pageId: string;
  readonly graph: SceneGraphLike;
  readonly components: ComponentIndexReader;
  readonly target: SceneTarget;
  readonly projection?: InstanceTreeProjection;
  /** Renderer-owned intrinsic geometry; omitted by headless domain callers. */
  readonly projectLayoutNode?: ResolveInstanceTreeInput['projectLayoutNode'];
  /** Resolutions shared with the caller's other readers. */
  readonly memo?: ResolveInstanceTreeInput['memo'];
}

export interface ResolvedSceneTarget {
  readonly target: SceneTarget;
  readonly node: BaseNode;
  /** Actual source variant of this instance occurrence, including nested swaps. */
  readonly activeVariant?: BaseNode;
  /** The physical layer of the component. */
  readonly sourceNode: BaseNode;
  /**
   * That layer with the component property values and the overrides the
   * instances inside the component keep on it, before {@link rootInstance}'s
   * own. Absent where nothing inside the component changes the source; its
   * geometry is not laid out.
   */
  readonly inheritedNode?: BaseNode | undefined;
  readonly rootInstance: BaseNode | undefined;
  readonly layerPath: ComponentLayerPath;
  readonly parentTarget: SceneTarget | null;
  readonly worldAffine: Affine2D;
  readonly clipChain: readonly ResolvedClipRegion[];
}

/** Resolve one canonical selection target without materializing virtual nodes. */
export function resolveSceneTarget(
  input: ResolveSceneTargetInput,
): ResolvedSceneTarget | undefined {
  if (input.target.kind === 'instance-layer') {
    const target = input.target;
    const tree = resolveInstanceTree({
      pageId: input.pageId,
      graph: input.graph,
      components: input.components,
      projectLayoutNode: input.projectLayoutNode,
      memo: input.memo,
      instanceId: target.instanceId,
      ...(input.projection === undefined
        ? {}
        : { projection: input.projection }),
    });
    return tree?.hierarchy.find(target);
  }
  const node = input.graph.getNode(input.target.nodeId);
  if (node === undefined) return undefined;
  if (hasComponent(node, 'instance')) {
    return resolveInstanceTree({
      pageId: input.pageId,
      graph: input.graph,
      components: input.components,
      projectLayoutNode: input.projectLayoutNode,
      memo: input.memo,
      instanceId: node.id,
      ...(input.projection === undefined
        ? {}
        : { projection: input.projection }),
    })?.root;
  }
  return {
    target: input.target,
    node,
    sourceNode: node,
    rootInstance: undefined,
    layerPath: [],
    parentTarget:
      node.parentId === null ? null : { kind: 'node', nodeId: node.parentId },
    worldAffine: nodeWorldAffine(input.graph, node.id),
    clipChain: [],
  };
}

export interface ResolveSceneTargetsInput extends Omit<
  ResolveSceneTargetInput,
  'target' | 'projection'
> {
  readonly targets: readonly SceneTarget[];
}

/** Resolve a selection while sharing each instance occurrence projection once. */
export function resolveSceneTargets(
  input: ResolveSceneTargetsInput,
): readonly ResolvedSceneTarget[] {
  const trees = new Map<string, ReturnType<typeof resolveInstanceTree>>();
  const treeFor = (instanceId: string) => {
    if (!trees.has(instanceId)) {
      const tree = resolveInstanceTree({ ...input, instanceId });
      trees.set(instanceId, tree);
    }
    return trees.get(instanceId);
  };
  return input.targets.flatMap((target) => {
    if (target.kind === 'instance-layer') {
      const match = treeFor(target.instanceId)?.hierarchy.find(target);
      return match === undefined ? [] : [match];
    }
    const node = input.graph.getNode(target.nodeId);
    if (node !== undefined && hasComponent(node, 'instance')) {
      const root = treeFor(node.id)?.root;
      return root === undefined ? [] : [root];
    }
    const resolved = resolveSceneTarget({ ...input, target });
    return resolved === undefined ? [] : [resolved];
  });
}
