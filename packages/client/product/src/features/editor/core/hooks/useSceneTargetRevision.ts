import type { SceneGraph, SceneTarget } from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';
import type { AuthoredProjectionDependency } from '@/features/editor/core/hooks/useAuthoredEditProjection';
import { collectSceneTargetDependencies } from '../engine/sceneDependencies';
import { useSceneDependencyRevision } from './sceneDependencies';

/**
 * A revision that moves only when a change reaches what resolving `targets`
 * reads: the targets, their ancestors and the component sources instances
 * render. `except-position` readers ignore batches that only moved nodes.
 */
export function useSceneTargetRevision(
  doc: WorkspaceDoc,
  graph: SceneGraph | null,
  targets: readonly SceneTarget[],
  key: string,
  dependency: AuthoredProjectionDependency,
): number {
  return useSceneDependencyRevision(
    doc,
    graph,
    key,
    (dependencies, current) =>
      collectSceneTargetDependencies(current, targets, dependencies),
    dependency === 'except-position',
  );
}
