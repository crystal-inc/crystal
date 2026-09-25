import { suggestionDismissKeys, type CanvasSuggestion } from './continuation';
import type { ContextualCandidateInput } from './contextualCandidates';
import { withSuggestionContext } from './contextEvidence';
import { proposeCanvasSuggestions } from './insertionCandidates';

/** Groups are a selection scope, not a shape whose corners can be changed. */
export function proposeSelectionSuggestions(
  input: Omit<ContextualCandidateInput, 'selectedId'> & {
    readonly selectedIds: readonly string[];
  },
): readonly CanvasSuggestion[] {
  const graph = input.page.sceneGraph;
  const roots = [...new Set(input.selectedIds)].slice(0, 32);
  const first = roots[0];
  if (!first) return [];
  if (roots.length === 1 && !graph.getNode(first)?.components.children)
    return proposeCanvasSuggestions({ ...input, selectedId: first });

  const queue = [...roots];
  const visited = new Set<string>();
  const members: string[] = [];
  while (queue.length && visited.size < 64 && members.length < 32) {
    const id = queue.shift()!;
    if (visited.has(id)) continue;
    visited.add(id);
    const node = graph.getNode(id);
    if (
      !node ||
      !node.components.appearance.visible ||
      node.components.appearance.locked
    )
      continue;
    members.push(id);
    if (node.components.children)
      queue.push(
        ...graph
          .getChildIds(id)
          .slice(0, Math.max(0, 64 - visited.size - queue.length)),
      );
  }
  const scope = new Set(members);
  const authored =
    roots.length === 1
      ? [...input.history]
          .reverse()
          .find((action) => action.nodeId === first && action.kind === 'edited')
      : undefined;
  const pools = members.map((selectedId) =>
    proposeCanvasSuggestions({ ...input, selectedId }).filter(
      (candidate) =>
        candidate.targetIds.every((id) => scope.has(id)) ||
        (candidate.kind !== 'insert' &&
          candidate.evidenceIds.includes(first) &&
          !!authored?.changes[
            candidate.property === 'cornerRadius'
              ? 'radius'
              : candidate.property
          ]),
    ),
  );
  const candidates: CanvasSuggestion[] = [];
  const seen = new Set<string>();
  // Take turns between members so the first shape cannot consume the whole budget.
  for (let index = 0; index < 12 && candidates.length < 12; index++) {
    for (const pool of pools) {
      const candidate = pool[index];
      if (!candidate) continue;
      const key = suggestionDismissKeys(candidate).slice().sort().join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      candidates.push({ ...candidate, id: `selection_${candidates.length}` });
      if (candidates.length === 12) break;
    }
  }
  return withSuggestionContext({ ...input, selectedId: first }, candidates);
}
