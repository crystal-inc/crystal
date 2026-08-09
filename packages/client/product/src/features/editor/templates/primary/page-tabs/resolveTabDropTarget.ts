/** Pure horizontal pointer position to page-strip drop target resolution. */

export interface TabDropCandidate {
  readonly kind: 'page' | 'group';
  readonly id: string;
  readonly left: number;
  readonly right: number;
}

export type TabDropTarget =
  | {
      readonly kind: 'before';
      readonly entityId: string;
      readonly entityKind: 'page' | 'group';
    }
  | {
      readonly kind: 'after';
      readonly entityId: string;
      readonly entityKind: 'page' | 'group';
    }
  | { readonly kind: 'into-group'; readonly groupId: string }
  | null;

export function resolveTabDropTarget(
  candidates: readonly TabDropCandidate[],
  pointerX: number,
  draggedIds: readonly string[],
  draggedKind: 'page' | 'group',
): TabDropTarget {
  const dragged = new Set(draggedIds);
  const eligible =
    draggedKind === 'group'
      ? candidates.filter((candidate) => candidate.kind === 'group')
      : candidates;
  const hits = eligible.filter(
    (candidate) =>
      !dragged.has(candidate.id) &&
      pointerX >= candidate.left &&
      pointerX <= candidate.right,
  );
  if (hits.length === 0) return null;

  const target = hits.reduce((narrowest, candidate) =>
    candidate.right - candidate.left < narrowest.right - narrowest.left
      ? candidate
      : narrowest,
  );
  if (target.kind === 'group' && draggedKind === 'page') {
    return { kind: 'into-group', groupId: target.id };
  }

  return pointerX < (target.left + target.right) / 2
    ? { kind: 'before', entityId: target.id, entityKind: target.kind }
    : { kind: 'after', entityId: target.id, entityKind: target.kind };
}
