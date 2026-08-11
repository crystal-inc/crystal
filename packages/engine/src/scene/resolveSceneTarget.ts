import { hasComponent } from '../nodes/guards';
import type { BaseNode } from '../nodes/types';
import type { ComponentIndexReader } from './ComponentIndexReader';
import type { ComponentLayerPath } from './componentIdentity';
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
  readonly parentId: string | null;
}

/** Resolve one canonical selection target without materializing virtual nodes. */
export function resolveSceneTarget(
  input: ResolveSceneTargetInput,
): ResolvedSceneTarget | undefined {
  if (input.target.kind === 'instance-layer') return undefined;
  const node = input.graph.getNode(input.target.nodeId);
  if (node === undefined) return undefined;
  return {
    target: input.target,
    node,
    sourceNode: node,
    rootInstance: hasComponent(node, 'instance') ? node : undefined,
    layerPath: [],
    parentId: node.parentId,
  };
}
