import type {
  SceneTarget,
  SceneTargetKey,
} from '@repo/engine/scene';
import { nodeSceneTarget } from '@repo/engine/scene';

export { nodeSceneTarget } from '@repo/engine/scene';

export function nodeSceneTargets(nodeIds: Iterable<string>): SceneTarget[] {
  return [...nodeIds].map(nodeSceneTarget);
}

/** Renderer-facing read model; Product owns mutation and ordering semantics. */
export interface RendererSceneSelection {
  readonly targets: ReadonlyMap<SceneTargetKey, SceneTarget>;
  readonly primaryKey: SceneTargetKey | null;
  readonly hoveredTarget: SceneTarget | null;
  readonly dropTargetFrameId: string | null;
}

/** Local projection for legacy algorithms that operate on materialized nodes. */
export function selectedNodeIds(
  selection: RendererSceneSelection,
): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const target of selection.targets.values()) {
    if (target.kind === 'node') ids.add(target.nodeId);
  }
  return ids;
}

/** Local projection for hover chrome that currently draws concrete nodes. */
export function hoveredNodeId(
  selection: RendererSceneSelection,
): string | null {
  return selection.hoveredTarget?.kind === 'node'
    ? selection.hoveredTarget.nodeId
    : null;
}
