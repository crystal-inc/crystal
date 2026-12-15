import { useMemo } from 'react';
import { sceneTargetKey, type SceneTarget } from '@repo/engine/scene';
import { useSceneGraph, useScenePageId } from '@/features/editor/core/hooks';
import { useSceneDependencyRevision } from '@/features/editor/core/hooks/sceneDependencies';
import { useProgramRegistryVersion } from '@/features/editor/core/hooks/useProgramDefinition';
import { collectSelectionSubtreeDependencies } from '@/features/editor/core/engine/sceneDependencies';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { exportHasMotionSteps } from '@/features/editor/core/operations/export/video/exportHasMotion';
import {
  createInspectorWork,
  useInspectorWork,
} from '@/features/editor/core/hooks/inspectorWork';

/**
 * Whether exporting `targets` would move (`exportHasMotion`), walked in
 * inspector slices and redone only for an edit inside their subtrees, a
 * component source they render, or a program definition change.
 */
export function useExportMotion(targets: readonly SceneTarget[]): boolean {
  const doc = useWorkspaceDoc();
  const graph = useSceneGraph();
  const pageId = useScenePageId();
  const programsVersion = useProgramRegistryVersion();
  const key = `${pageId}:${targets.map(sceneTargetKey).join('|')}`;
  const revision = useSceneDependencyRevision(
    doc,
    graph,
    key,
    (dependencies, current) =>
      collectSelectionSubtreeDependencies(current, targets, dependencies),
    true,
  );
  const work = useMemo(
    () =>
      createInspectorWork(function* () {
        if (!graph || !pageId || doc.isAwaitingAuthority()) return false;
        return yield* exportHasMotionSteps({
          pageId,
          graph,
          components: doc.componentIndex,
          programs: doc.programs,
          targets,
        });
      }),
    // `key` stands for the target values; the revision restarts the same work.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [doc, graph, pageId, key],
  );
  // The last answer stays while a re-walk runs, so the control does not blink.
  return (
    useInspectorWork(work, `${revision}:${programsVersion}`).value ?? false
  );
}
