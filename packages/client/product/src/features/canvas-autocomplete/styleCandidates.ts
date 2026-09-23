import { planEditIntents } from '@repo/engine/operations';
import { continuationNode, type CanvasStyleSuggestion } from './continuation';
import type { ContextualCandidateInput } from './contextualCandidates';
import { rankContextReferences } from './contextEvidence';
import {
  STYLE_RECIPES,
  styleValueKey,
  type StyleRecipe,
} from './styleProperties';

export function proposeStyleCandidates(
  input: ContextualCandidateInput,
): readonly CanvasStyleSuggestion[] {
  const graph = input.page.sceneGraph;
  const focus = input.entries.get(input.selectedId);
  if (!focus || (!input.invoked && !input.history.length)) return [];
  const references = rankContextReferences(input.entries, focus).slice(0, 12);
  const candidates: CanvasStyleSuggestion[] = [];
  const seen = new Set<string>();
  const latest = [...input.history]
    .reverse()
    .find(
      (action) =>
        action.kind === 'edited' && action.nodeId === input.selectedId,
    );
  const offer = (
    targetId: string,
    referenceId: string,
    recipe: StyleRecipe,
    authored: boolean,
  ) => {
    const node = graph.getNode(targetId),
      reference = graph.getNode(referenceId);
    const target = node && continuationNode(graph, node);
    if (
      !node ||
      !reference ||
      !target ||
      input.protectedProperties.has(`${targetId}:${recipe.key}`)
    )
      return;
    if (
      [node, reference].some((entry) =>
        Object.keys(entry.components.valueSources?.sources ?? {}).some((key) =>
          recipe.bindingPrefixes.some((prefix) => key.startsWith(prefix)),
        ),
      )
    )
      return;
    const value = recipe.read(reference);
    if (value == null || (!authored && Array.isArray(value) && !value.length))
      return;
    const before = styleValueKey(recipe.read(node)),
      after = styleValueKey(value);
    const key = `${targetId}:${recipe.key}:${after}`;
    if (
      before === after ||
      after.length > 2000 ||
      input.dismissed.has(key) ||
      seen.has(key)
    )
      return;
    const prepared = recipe.prepare(node, reference);
    if (!prepared || !prepared.intents.length) return;
    const plan = planEditIntents(
      { pageId: input.page.id, graph, components: input.doc.componentIndex },
      prepared.intents,
    );
    if (!plan.ok) return;
    seen.add(key);
    candidates.push({
      kind: 'style',
      id: `style_${candidates.length}`,
      pageId: input.page.id,
      revision: input.doc.getRevision(),
      property: recipe.key,
      before,
      after,
      targetIds: [targetId],
      targets: [target],
      evidenceIds: [referenceId],
      label: `Match ${recipe.label} on “${node.name}”`,
      explanation: `Use ${recipe.label} from “${reference.name}”`,
      description: `Apply ${recipe.label} from “${reference.name}” to “${node.name}”. ${authored ? 'Continue the user’s latest authored style edit.' : 'Only if these elements have a related design role.'} Preserve content, hierarchy and unrelated properties.`,
      context: '',
      selectionMode: 'contextual',
      intents: prepared.intents,
      preview: prepared.preview,
    });
  };
  // A demonstrated style edit can continue onto differently shaped or nested peers.
  for (const recipe of STYLE_RECIPES) {
    if (!latest?.changes[recipe.key]) continue;
    for (const reference of references.slice(0, 6)) {
      offer(reference.id, input.selectedId, recipe, true);
      if (candidates.length >= 4) break;
    }
    if (candidates.length >= 4) break;
  }
  for (const recipe of STYLE_RECIPES) {
    let offered = 0;
    for (const reference of references) {
      const before = candidates.length;
      offer(input.selectedId, reference.id, recipe, false);
      if (candidates.length > before) offered++;
      if (offered === 2 || candidates.length >= 10) break;
    }
    if (candidates.length >= 10) break;
  }
  return candidates;
}
