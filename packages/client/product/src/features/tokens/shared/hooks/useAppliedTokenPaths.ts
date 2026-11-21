import { useMemo } from 'react';
import { asPureReference } from '@repo/engine/tokens';
import {
  useSceneGraph,
  useSelectedIds,
} from '@/features/editor/core/hooks';
import { useSceneDependencyRevision } from '@/features/editor/core/hooks/sceneDependencies';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';

/**
 * The Token paths currently bound anywhere on the selection — what the panel
 * needs to show a designer, at a glance, which Tokens are on what they picked.
 *
 * Deliberately NOT derived from `valueSourceIndex`, which maps a Token to its
 * consumers: answering this from it would mean inverting the index over every
 * Token in the document, where the nodes themselves answer it directly in one
 * pass over the selection.
 *
 * Computed ONCE for the whole list rather than per Token, because the cost is
 * (selected nodes x their sources) and a Set answers every chip from it.
 */
export function useAppliedTokenPaths(): ReadonlySet<string> {
  const selectedIds = useSelectedIds();
  const doc = useWorkspaceDoc();
  const graph = useSceneGraph();
  const revision = useSceneDependencyRevision(
    doc,
    graph,
    [...selectedIds].join('\n'),
    (dependencies) => {
      for (const id of selectedIds) dependencies.nodes.add(id);
    },
    true,
  );

  return useMemo(() => {
    const applied = new Set<string>();
    for (const id of selectedIds) {
      const sources = graph?.getNode(id)?.components.valueSources?.sources;
      if (!sources) continue;
      for (const entry of Object.values(sources)) {
        // A binding is a source that is a PURE reference. One that merely
        // mentions a Token inside an expression (`{spacing.base} * 2`) is
        // authored arithmetic: the Token informs the value but does not sit on
        // the property, so the chip must not claim it does.
        const path = asPureReference(entry.source);
        if (path !== null) applied.add(path);
      }
    }
    return applied;
    // `revision` stands in for the selected nodes' mutable contents.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedIds, graph, revision]);
}
