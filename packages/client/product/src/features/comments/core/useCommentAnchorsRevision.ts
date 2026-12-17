import type { SceneGraph } from '@repo/engine/scene';
import type { CommentThread, WorkspaceDoc } from '@repo/workspace';
import { useSceneDependencyRevision } from '@/features/editor/core/hooks/sceneDependencies';

/**
 * A revision that moves when a pin's anchor can move: an anchored node or one
 * of its ancestors changes, appears or goes. Other scene writes leave the pins
 * where they are, so the layer does not re-place them.
 */
export function useCommentAnchorsRevision(
  doc: WorkspaceDoc,
  graph: SceneGraph | null,
  threads: readonly CommentThread[],
): number {
  const anchored = threads.flatMap((thread) =>
    thread.anchor.kind === 'node' ? [thread.anchor.nodeId] : [],
  );
  return useSceneDependencyRevision(
    doc,
    graph,
    anchored.join('\n'),
    (dependencies, current) => {
      for (const id of anchored) {
        dependencies.nodes.add(id);
        for (const ancestor of current.getAncestors(id))
          dependencies.nodes.add(ancestor.id);
      }
    },
  );
}
