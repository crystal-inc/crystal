import { continuationNode, type CanvasContinuation } from './continuation';
import {
  continuationIntent,
  hasDrivenContinuationProperty,
} from './properties';
import {
  contextualCandidateKey,
  proposeContextualCandidates,
  type ContextualCandidateInput,
} from './contextualCandidates';
import { rankContextReferences } from './contextEvidence';

/** One demonstrated edit is evidence to evaluate, not a command to copy it everywhere. */
export function proposeRecentEditCandidates(
  input: ContextualCandidateInput,
): readonly CanvasContinuation[] {
  const action = [...input.history]
    .reverse()
    .find(
      (entry) => entry.kind === 'edited' && entry.nodeId === input.selectedId,
    );
  const source = input.page.sceneGraph.getNode(input.selectedId);
  const focus = input.entries.get(input.selectedId);
  if (!action || !source || !focus) return [];
  const result: CanvasContinuation[] = [];
  const changes = (['radius', 'width', 'height', 'opacity'] as const).flatMap(
    (field) => {
      const change = action.changes[field];
      if (!change) return [];
      const property = (
        {
          radius: 'cornerRadius',
          width: 'width',
          height: 'height',
          opacity: 'opacity',
        } as const
      )[field];
      return property && typeof change.after === 'number'
        ? [{ property, after: change.after }]
        : [];
    },
  );
  for (const reference of rankContextReferences(input.entries, focus)
    .filter((node) => node.parentId === focus.parentId)
    .slice(0, 6)) {
    const node = input.page.sceneGraph.getNode(reference.id);
    const target = node && continuationNode(input.page.sceneGraph, node);
    if (!target) continue;
    for (const { property, after } of changes) {
      const before = target.values[property];
      if (
        before === null ||
        before === after ||
        !target.eligible.includes(property) ||
        input.protectedProperties.has(`${target.id}:${property}`) ||
        input.dismissed.has(contextualCandidateKey(target.id, property, after))
      )
        continue;
      if (property === 'cornerRadius') {
        const radius = proposeContextualCandidates({
          ...input,
          selectedId: target.id,
        }).find(
          (candidate) =>
            candidate.property === property &&
            candidate.evidenceIds.includes(source.id),
        );
        if (radius)
          result.push({
            ...radius,
            id: `recent_${result.length}`,
            description: `${radius.description} The user just authored this radius on the reference. Evaluate whether this other element shares its role; only one demonstrated edit is available.`,
          });
      } else if (!hasDrivenContinuationProperty(source, property)) {
        result.push({
          id: `recent_${result.length}`,
          pageId: input.page.id,
          revision: input.doc.getRevision(),
          property,
          before,
          after,
          targetIds: [target.id],
          targets: [target],
          evidenceIds: [source.id],
          label: `Set ${property} to ${after} on “${reference.name}”`,
          explanation: `Continue your edit from “${focus.name}”`,
          description: `Set ${property} on “${reference.name}” from ${before} to ${after}, following one authored edit of “${focus.name}”. Decide whether these elements share a relevant role; matching appearance is not required.`,
          context: '',
          selectionMode: 'contextual',
          intents: [continuationIntent(target.id, property, after)],
        });
      }
      if (result.length >= 3) return result;
    }
  }
  return result;
}
