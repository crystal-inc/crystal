import type { CanvasSuggestion } from './continuation';

/** Stable operation identity across regenerated IDs and document revisions. */
export function suggestionOperationKey(candidate: CanvasSuggestion): string {
  if (candidate.kind !== 'insert')
    return JSON.stringify([
      candidate.targetIds,
      candidate.property,
      candidate.after,
      candidate.intents,
    ]);
  return JSON.stringify([
    candidate.dismissKey,
    candidate.nodes.map((node) => ({
      type: node.type,
      name: node.name,
      parent:
        candidate.nodes.findIndex((n) => n.id === node.parentId) >= 0
          ? candidate.nodes.findIndex((n) => n.id === node.parentId)
          : node.parentId,
      components: node.components,
    })),
  ]);
}

type Ancestors = (id: string) => readonly string[];
function conflicts(
  a: CanvasSuggestion,
  b: CanvasSuggestion,
  ancestors: Ancestors,
): boolean {
  if (a.pageId !== b.pageId || a.revision !== b.revision) return true;
  if (a.kind !== 'insert' && b.kind !== 'insert') {
    if (
      a.property === b.property &&
      a.targetIds.some((id) => b.targetIds.includes(id))
    )
      return true;
    const moves = (c: typeof a) =>
      ['x', 'y', 'width', 'height'].includes(c.property);
    const movesReference = (change: typeof a, dependent: typeof a) =>
      moves(change) &&
      moves(dependent) &&
      dependent.evidenceIds.some((id) =>
        [id, ...ancestors(id)].some((reference) =>
          change.targetIds.includes(reference),
        ),
      );
    return (
      movesReference(a, b) ||
      movesReference(b, a) ||
      (moves(a) &&
        b.targetIds.some((id) =>
          ancestors(id).some((parent) => a.targetIds.includes(parent)),
        )) ||
      (moves(b) &&
        a.targetIds.some((id) =>
          ancestors(id).some((parent) => b.targetIds.includes(parent)),
        ))
    );
  }
  if (a.kind === 'insert' && b.kind === 'insert') {
    if (a.nodes.some((node) => b.nodes.some((other) => other.id === node.id)))
      return true;
    const x = a.nodes[0],
      y = b.nodes[0];
    if (!x || !y) return true;
    if (
      (y.parentId && a.evidenceIds.includes(y.parentId)) ||
      (x.parentId && b.evidenceIds.includes(x.parentId))
    )
      return true;
    const u = x.components.transform,
      v = y.components.transform;
    return (
      x.parentId === y.parentId &&
      u.x < v.x + v.width &&
      u.x + u.width > v.x &&
      u.y < v.y + v.height &&
      u.y + u.height > v.y
    );
  }
  const insertion = a.kind === 'insert' ? a : b;
  const update = a.kind === 'insert' ? b : a;
  if (insertion.kind !== 'insert') return true;
  const dependencies = new Set([
    ...insertion.targetIds,
    ...insertion.evidenceIds,
    ...insertion.nodes.flatMap((n) => (n.parentId ? [n.parentId] : [])),
  ]);
  for (const id of [...dependencies])
    for (const parent of ancestors(id)) dependencies.add(parent);
  return update.targetIds.some((id) => dependencies.has(id));
}

/** Alternatives remain alternatives; a displayed queue contains compatible operations only. */
export function compatibleSuggestions(
  candidates: readonly CanvasSuggestion[],
  ancestors: Ancestors = () => [],
): readonly CanvasSuggestion[] {
  const queue: CanvasSuggestion[] = [];
  for (const candidate of candidates) {
    if (queue.length === 12) break;
    if (!queue.some((other) => conflicts(candidate, other, ancestors)))
      queue.push(candidate);
  }
  return queue;
}
