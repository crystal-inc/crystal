import {
  nodeSceneTarget,
  sceneTargetKey,
  type SceneTarget,
  type SceneTargetKey,
  type ComponentIndexReader,
} from '@repo/engine/scene';
import type { RendererSceneSelection } from '../src/selection/projectSceneSelection';

export function nodeSelection(
  nodeIds: Iterable<string> = [],
  hoveredId: string | null = null,
  dropTargetFrameId: string | null = null,
): RendererSceneSelection {
  const targets = new Map<SceneTargetKey, SceneTarget>();
  let primaryKey: SceneTargetKey | null = null;
  for (const nodeId of nodeIds) {
    const target = nodeSceneTarget(nodeId);
    primaryKey = sceneTargetKey(target);
    targets.set(primaryKey, target);
  }
  return {
    targets,
    primaryKey,
    hoveredTarget: hoveredId === null ? null : nodeSceneTarget(hoveredId),
    dropTargetFrameId,
  };
}

export function targetSelection(
  selected: Iterable<SceneTarget> = [],
  hoveredTarget: SceneTarget | null = null,
  dropTargetFrameId: string | null = null,
): RendererSceneSelection {
  const targets = new Map<SceneTargetKey, SceneTarget>();
  let primaryKey: SceneTargetKey | null = null;
  for (const target of selected) {
    primaryKey = sceneTargetKey(target);
    targets.set(primaryKey, target);
  }
  return { targets, primaryKey, hoveredTarget, dropTargetFrameId };
}

export function nodeIdsFromTargets(targets: readonly SceneTarget[]): string[] {
  return targets.flatMap((target) =>
    target.kind === 'node' ? [target.nodeId] : [],
  );
}

export const emptyComponentIndex: ComponentIndexReader = {
  resolveComponentSet: () => undefined,
  getComponentSet: () => undefined,
  getVariant: () => undefined,
  getVariantLayer: () => undefined,
  getInstances: () => [],
};
