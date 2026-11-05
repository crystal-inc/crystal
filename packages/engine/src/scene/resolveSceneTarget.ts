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

/** Stable text-content baseline for range anchors, including instance content overrides. */
export function textRangeReferenceForTarget(resolved: ResolvedSceneTarget) {
  return resolved.rootInstance === undefined
    ? resolved.sourceNode.components.text?.doc
    : instanceTextRangeReference(
        resolved.sourceNode,
        resolved.layerPath,
        resolved.rootInstance.components.instanceOverrides?.properties ?? [],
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
}

export interface ResolvedSceneTarget {
  readonly target: SceneTarget;
  readonly node: BaseNode;
  /** Actual source variant of a nested occurrence, including component swaps. */
  readonly activeVariant?: BaseNode;
  readonly sourceNode: BaseNode;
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
      instanceId: target.instanceId,
      ...(input.projection === undefined
        ? {}
        : { projection: input.projection }),
    });
    return tree?.layers.find(
      ({ layerPath }) =>
        layerPath.length === target.layerPath.length &&
        layerPath.every(
          (segment, index) => segment === target.layerPath[index],
        ),
    );
  }
  const node = input.graph.getNode(input.target.nodeId);
  if (node === undefined) return undefined;
  if (hasComponent(node, 'instance')) {
    return resolveInstanceTree({
      pageId: input.pageId,
      graph: input.graph,
      components: input.components,
      projectLayoutNode: input.projectLayoutNode,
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
      trees.set(
        instanceId,
        resolveInstanceTree({
          pageId: input.pageId,
          graph: input.graph,
          components: input.components,
          projectLayoutNode: input.projectLayoutNode,
          instanceId,
        }),
      );
    }
    return trees.get(instanceId);
  };
  return input.targets.flatMap((target) => {
    if (target.kind === 'instance-layer') {
      const match = treeFor(target.instanceId)?.layers.find(
        ({ layerPath }) =>
          layerPath.length === target.layerPath.length &&
          layerPath.every(
            (segment, index) => segment === target.layerPath[index],
          ),
      );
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
