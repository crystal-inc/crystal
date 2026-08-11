import { nodeWorldAffine, type Affine2D } from '../geometry';
import type { BaseNode } from '../nodes/types';
import type { ComponentIndexReader } from './ComponentIndexReader';
import type { ComponentLayerPath } from './componentIdentity';
import {
  resolveInstanceLayer,
  type ResolvedClipRegion,
} from './resolvedInstanceTree';
import type { SceneGraphLike } from './SceneGraphLike';
import type { SceneTarget } from './targets';

export interface ResolveSceneTargetInput {
  readonly pageId: string;
  readonly graph: SceneGraphLike;
  readonly components: ComponentIndexReader;
  readonly target: SceneTarget;
}

export interface ResolvedSceneTarget {
  readonly target: SceneTarget;
  readonly node: BaseNode;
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
    return resolveInstanceLayer({
      pageId: input.pageId,
      graph: input.graph,
      components: input.components,
      instanceId: input.target.instanceId,
      layerPath: input.target.layerPath,
    });
  }
  const node = input.graph.getNode(input.target.nodeId);
  if (node === undefined) return undefined;
  return {
    target: input.target,
    node,
    sourceNode: node,
    rootInstance: node.components.instance ? node : undefined,
    layerPath: [],
    parentTarget:
      node.parentId === null
        ? null
        : { kind: 'node', nodeId: node.parentId },
    worldAffine: nodeWorldAffine(input.graph, node.id),
    clipChain: [],
  };
}
