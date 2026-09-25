import { applyEditIntents, type WorkspaceDoc } from '@repo/workspace';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import {
  CONTINUATION_ACTION_LABEL,
  continuationNode,
  type CanvasSuggestion,
} from './continuation';
import { continuationIntent } from './properties';
import { compatibleSuggestions } from './suggestionQueue';
import { STYLE_RECIPES, styleValueKey } from './styleProperties';
import { planEditIntents } from '@repo/engine/operations';

/** Revalidate inside the queued action; apply exactly the previewed target set as one undo item. */
export async function applyCanvasContinuation(input: {
  readonly doc: WorkspaceDoc;
  readonly candidate: CanvasSuggestion;
  readonly isCurrent: () => boolean;
}): Promise<boolean> {
  return applyCanvasContinuations({ ...input, candidates: [input.candidate] });
}

/** Validate the entire visible batch before any writes; one action means one Undo. */
export async function applyCanvasContinuations(input: {
  readonly doc: WorkspaceDoc;
  readonly candidates: readonly CanvasSuggestion[];
  readonly isCurrent: () => boolean;
}): Promise<boolean> {
  const { doc, candidates } = input;
  if (!candidates.length) return false;
  return runWorkspaceAction(doc, CONTINUATION_ACTION_LABEL, (mutation) => {
    const graph = doc.getPage(candidates[0]!.pageId)?.sceneGraph;
    if (
      !graph ||
      compatibleSuggestions(candidates, (id) =>
        graph.getAncestors(id).map((node) => node.id),
      ).length !== candidates.length
    )
      return false;
    if (
      !input.isCurrent() ||
      candidates.some((candidate) => doc.getRevision() !== candidate.revision)
    )
      return false;
    for (const candidate of candidates) {
      const page = doc.getPage(candidate.pageId);
      if (!page) return false;
      if (candidate.kind === 'style') {
        const recipe = STYLE_RECIPES.find(
          (entry) => entry.key === candidate.property,
        );
        if (
          !recipe ||
          candidate.targets.some((target) => {
            const node = page.sceneGraph.getNode(target.id);
            return (
              !node ||
              !continuationNode(page.sceneGraph, node) ||
              styleValueKey(recipe.read(node)) !== candidate.before
            );
          })
        )
          return false;
        if (
          !planEditIntents(
            {
              pageId: page.id,
              graph: page.sceneGraph,
              components: doc.componentIndex,
            },
            candidate.intents,
          ).ok
        )
          return false;
        continue;
      }
      if (candidate.kind === 'insert') {
        const ids = new Set(candidate.nodes.map((node) => node.id));
        if (
          candidate.nodes.some(
            (node) =>
              page.sceneGraph.getNode(node.id) ||
              (node.parentId &&
                !ids.has(node.parentId) &&
                !page.sceneGraph.getNode(node.parentId)),
          )
        )
          return false;
        continue;
      }
      for (const expected of candidate.targets) {
        const node = page.sceneGraph.getNode(expected.id);
        const current = node && continuationNode(page.sceneGraph, node);
        if (
          !current ||
          current.signature !== expected.signature ||
          !current.eligible.includes(candidate.property) ||
          current.values[candidate.property] !== candidate.before
        )
          return false;
      }
    }
    for (const candidate of candidates) {
      if (candidate.kind === 'insert') {
        for (const node of candidate.nodes)
          mutation.scene(candidate.pageId).addNode(node, node.parentId);
        continue;
      }
      if (candidate.kind === 'style') {
        applyEditIntents(doc, mutation, {
          pageId: candidate.pageId,
          intents: candidate.intents,
        });
        continue;
      }
      applyEditIntents(doc, mutation, {
        pageId: candidate.pageId,
        intents:
          candidate.intents ??
          candidate.targetIds.map((id) =>
            continuationIntent(id, candidate.property, candidate.after),
          ),
      });
    }
    return true;
  });
}
