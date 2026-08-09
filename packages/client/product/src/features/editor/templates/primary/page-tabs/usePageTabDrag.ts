import { useCallback, useMemo, useRef, useState } from 'react';
import { useMountEffect, useWindowEvent } from '@repo/shared/react';
import type { PageStripAnchor, PageStripEntry } from '@repo/workspace';
import {
  resolveTabDropTarget,
  type TabDropCandidate,
  type TabDropTarget,
} from './resolveTabDropTarget';

export interface TabDropCommit {
  readonly groupId: string | null;
  readonly anchor: PageStripAnchor;
}

/** Translate a visual target into its destination parent and sibling anchor. */
export function commitTabDrop(
  target: TabDropTarget,
  entries: readonly PageStripEntry[],
): TabDropCommit | null {
  if (!target) return null;
  if (target.kind === 'into-group') {
    return { groupId: target.groupId, anchor: null };
  }

  const anchor: PageStripAnchor =
    target.kind === 'before'
      ? { before: target.entityId }
      : { after: target.entityId };
  if (target.entityKind === 'group') return { groupId: null, anchor };

  const owningEntry = entries.find(
    (entry): entry is Extract<PageStripEntry, { kind: 'group' }> =>
      entry.kind === 'group' &&
      entry.pages.some((page) => page.id === target.entityId),
  );
  return { groupId: owningEntry?.group.id ?? null, anchor };
}

interface UsePageTabDragOptions {
  entries: readonly PageStripEntry[];
  selectedIds: readonly string[];
  movePages: (
    pageIds: readonly string[],
    groupId: string | null,
    anchor: PageStripAnchor,
  ) => void;
  moveGroup: (groupId: string, anchor: PageStripAnchor) => void;
}

function measureCandidates(root: HTMLElement | null): TabDropCandidate[] {
  if (!root) return [];

  const groups: TabDropCandidate[] = [
    ...root.querySelectorAll<HTMLElement>('[data-page-group-id]'),
  ].flatMap((element) => {
    const id = element.dataset.pageGroupId;
    if (!id) return [];
    const rect = element.getBoundingClientRect();
    return [{ kind: 'group', id, left: rect.left, right: rect.right }];
  });
  const pages: TabDropCandidate[] = [
    ...root.querySelectorAll<HTMLElement>('[data-page-tab-id]'),
  ].flatMap((element) => {
    const id = element.dataset.pageTabId;
    if (!id) return [];
    const rect = element.getBoundingClientRect();
    const parentGroupId =
      element.closest<HTMLElement>('[data-page-group-id]')?.dataset
        .pageGroupId ?? null;
    return [
      {
        kind: 'page',
        id,
        left: rect.left,
        right: rect.right,
        parentGroupId,
      },
    ];
  });

  return [...groups, ...pages];
}

export function usePageTabDrag({
  entries,
  selectedIds,
  movePages,
  moveGroup,
}: UsePageTabDragOptions) {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [target, setTarget] = useState<TabDropTarget>(null);
  const stripRef = useRef<HTMLDivElement | null>(null);
  const candidatesRef = useRef<readonly TabDropCandidate[]>([]);
  const didDragRef = useRef(false);
  const releaseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearReleaseTimer = useCallback(() => {
    if (releaseTimerRef.current === null) return;
    clearTimeout(releaseTimerRef.current);
    releaseTimerRef.current = null;
  }, []);
  useMountEffect(() => clearReleaseTimer);

  const isGroupId = useCallback(
    (id: string) =>
      entries.some((entry) => entry.kind === 'group' && entry.group.id === id),
    [entries],
  );
  const draggedKind: 'page' | 'group' =
    draggingId && isGroupId(draggingId) ? 'group' : 'page';
  const draggedIds = useMemo(() => {
    if (!draggingId) return [];
    if (isGroupId(draggingId)) return [draggingId];
    return selectedIds.includes(draggingId) ? selectedIds : [draggingId];
  }, [draggingId, isGroupId, selectedIds]);

  useWindowEvent(
    'pointermove',
    useCallback(
      (event: PointerEvent) => {
        setTarget(
          resolveTabDropTarget(
            candidatesRef.current,
            event.clientX,
            draggedIds,
            draggedKind,
          ),
        );
      },
      [draggedIds, draggedKind],
    ),
    draggingId !== null,
  );

  const getDragGroup = useCallback(
    (sourceId: string) =>
      !isGroupId(sourceId) && selectedIds.includes(sourceId)
        ? [...selectedIds]
        : [sourceId],
    [isGroupId, selectedIds],
  );

  const handleDragStart = useCallback(
    ({ sourceId }: { sourceId: string }) => {
      clearReleaseTimer();
      candidatesRef.current = measureCandidates(stripRef.current);
      didDragRef.current = true;
      setDraggingId(sourceId);
    },
    [clearReleaseTimer],
  );

  const handleDragEnd = useCallback(
    (event: { sourceId: string; canceled: boolean }) => {
      const dragged = draggedIds;
      const wasGroupDrag = isGroupId(event.sourceId);
      const resolved = target;
      candidatesRef.current = [];
      setDraggingId(null);
      setTarget(null);
      clearReleaseTimer();
      releaseTimerRef.current = setTimeout(() => {
        didDragRef.current = false;
        releaseTimerRef.current = null;
      }, 0);
      if (event.canceled || !resolved) return;

      const commit = commitTabDrop(resolved, entries);
      if (!commit) return;
      if (wasGroupDrag) {
        if (commit.groupId === null) moveGroup(event.sourceId, commit.anchor);
        return;
      }
      movePages(dragged, commit.groupId, commit.anchor);
    },
    [
      clearReleaseTimer,
      draggedIds,
      entries,
      isGroupId,
      moveGroup,
      movePages,
      target,
    ],
  );

  const consumedByDrag = useCallback(() => didDragRef.current, []);

  return {
    stripRef,
    target,
    draggingId,
    getDragGroup,
    handleDragStart,
    handleDragEnd,
    consumedByDrag,
  };
}
