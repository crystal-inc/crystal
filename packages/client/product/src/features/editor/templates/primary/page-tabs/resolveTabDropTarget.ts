/** Pure horizontal pointer position to page-strip drop target resolution. */

export type TabDropCandidate =
  | {
      readonly kind: 'page';
      readonly id: string;
      readonly left: number;
      readonly right: number;
      readonly parentGroupId: string | null;
    }
  | {
      readonly kind: 'group';
      readonly id: string;
      readonly left: number;
      readonly right: number;
    };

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

const GROUP_EDGE_FRACTION = 0.1;

function isRootCandidate(candidate: TabDropCandidate): boolean {
  return candidate.kind === 'group' || candidate.parentGroupId === null;
}

function findGapTarget(
  candidates: readonly TabDropCandidate[],
  pointerX: number,
  dragged: ReadonlySet<string>,
): Exclude<TabDropTarget, null | { kind: 'into-group' }> | null {
  const ordered = [...candidates].sort((left, right) => left.left - right.left);
  for (let index = 1; index < ordered.length; index += 1) {
    const previous = ordered[index - 1];
    const next = ordered[index];
    if (
      !previous ||
      !next ||
      pointerX < previous.right ||
      pointerX > next.left
    ) {
      continue;
    }
    if (!dragged.has(next.id)) {
      return { kind: 'before', entityId: next.id, entityKind: next.kind };
    }
    if (!dragged.has(previous.id)) {
      return {
        kind: 'after',
        entityId: previous.id,
        entityKind: previous.kind,
      };
    }
  }
  return null;
}

function findMemberGapTarget(
  candidates: readonly TabDropCandidate[],
  pointerX: number,
  dragged: ReadonlySet<string>,
): Exclude<TabDropTarget, null | { kind: 'into-group' }> | null {
  const parentIds = new Set(
    candidates.flatMap((candidate) =>
      candidate.kind === 'page' && candidate.parentGroupId
        ? [candidate.parentGroupId]
        : [],
    ),
  );
  for (const parentId of parentIds) {
    const target = findGapTarget(
      candidates.filter(
        (candidate) =>
          candidate.kind === 'page' && candidate.parentGroupId === parentId,
      ),
      pointerX,
      dragged,
    );
    if (target) return target;
  }
  return null;
}

export function resolveTabDropTarget(
  candidates: readonly TabDropCandidate[],
  pointerX: number,
  draggedIds: readonly string[],
  draggedKind: 'page' | 'group',
): TabDropTarget {
  const dragged = new Set(draggedIds);
  const eligible = candidates.filter(
    (candidate) => draggedKind === 'page' || isRootCandidate(candidate),
  );
  const draggedPageHit = eligible.some(
    (candidate) =>
      candidate.kind === 'page' &&
      dragged.has(candidate.id) &&
      pointerX >= candidate.left &&
      pointerX <= candidate.right,
  );
  if (draggedPageHit) return null;

  const pageHits = eligible.filter(
    (candidate) =>
      candidate.kind === 'page' &&
      !dragged.has(candidate.id) &&
      pointerX >= candidate.left &&
      pointerX <= candidate.right,
  );
  if (pageHits.length > 0) {
    const target = pageHits.reduce((narrowest, candidate) =>
      candidate.right - candidate.left < narrowest.right - narrowest.left
        ? candidate
        : narrowest,
    );
    return pointerX < (target.left + target.right) / 2
      ? { kind: 'before', entityId: target.id, entityKind: 'page' }
      : { kind: 'after', entityId: target.id, entityKind: 'page' };
  }

  if (draggedKind === 'page') {
    const memberGapTarget = findMemberGapTarget(candidates, pointerX, dragged);
    if (memberGapTarget) return memberGapTarget;
  }

  const groupHits = eligible.filter(
    (candidate) =>
      candidate.kind === 'group' &&
      !dragged.has(candidate.id) &&
      pointerX >= candidate.left &&
      pointerX <= candidate.right,
  );
  if (groupHits.length > 0) {
    const target = groupHits.reduce((narrowest, candidate) =>
      candidate.right - candidate.left < narrowest.right - narrowest.left
        ? candidate
        : narrowest,
    );
    if (draggedKind === 'group') {
      return pointerX < (target.left + target.right) / 2
        ? { kind: 'before', entityId: target.id, entityKind: 'group' }
        : { kind: 'after', entityId: target.id, entityKind: 'group' };
    }

    const edgeWidth = (target.right - target.left) * GROUP_EDGE_FRACTION;
    if (pointerX <= target.left + edgeWidth) {
      return { kind: 'before', entityId: target.id, entityKind: 'group' };
    }
    if (pointerX >= target.right - edgeWidth) {
      return { kind: 'after', entityId: target.id, entityKind: 'group' };
    }
    return { kind: 'into-group', groupId: target.id };
  }

  return findGapTarget(candidates.filter(isRootCandidate), pointerX, dragged);
}
