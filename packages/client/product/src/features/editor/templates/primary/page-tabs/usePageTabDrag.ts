import { useCallback, useMemo, useRef, useState } from 'react';
import { useMountEffect, useWindowEvent } from '@repo/shared/react';
import type { PageStripAnchor, PageStripEntry } from '@repo/workspace';
import type { SplitDropZone } from '@/features/editor/core/editor-space/splitDropZone';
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
  /**
   * Where a page released at this pointer would open beside Main, or `null`
   * when it would not. Absent where there is no split to make.
   */
  resolveSplitDrop?: (pointer: {
    x: number;
    y: number;
  }) => SplitDropZone | null;
  /** Makes a split with the dragged page in the pane it was released over. */
  onSplitDrop?: (pageId: string, pane: SplitDropZone['pane']) => void;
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
  resolveSplitDrop,
  onSplitDrop,
}: UsePageTabDragOptions) {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [target, setTarget] = useState<TabDropTarget>(null);
  // A page pulled down out of the strip, over the trailing half of the work
  // area, is offered a split instead of a place in the strip; the two targets
  // are exclusive, so a release does exactly one of them.
  const [splitZone, setSplitZone] = useState<SplitDropZone | null>(null);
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
        const zone =
          draggedKind === 'page'
            ? (resolveSplitDrop?.({ x: event.clientX, y: event.clientY }) ??
              null)
            : null;
        setSplitZone((previous) =>
          previous &&
          zone &&
          previous.pane === zone.pane &&
          previous.rect.x === zone.rect.x &&
          previous.rect.y === zone.rect.y &&
          previous.rect.width === zone.rect.width &&
          previous.rect.height === zone.rect.height
            ? previous
            : zone,
        );
        setTarget(
          zone
            ? null
            : resolveTabDropTarget(
                candidatesRef.current,
                event.clientX,
                draggedIds,
                draggedKind,
              ),
        );
      },
      [draggedIds, draggedKind, resolveSplitDrop],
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
      const split = splitZone;
      candidatesRef.current = [];
      setDraggingId(null);
      setTarget(null);
      setSplitZone(null);
      clearReleaseTimer();
      releaseTimerRef.current = setTimeout(() => {
        didDragRef.current = false;
        releaseTimerRef.current = null;
      }, 0);
      if (event.canceled) return;
      if (split && !wasGroupDrag) {
        onSplitDrop?.(event.sourceId, split.pane);
        return;
      }
      if (!resolved) return;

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
      onSplitDrop,
      splitZone,
      target,
    ],
  );

  const consumedByDrag = useCallback(() => didDragRef.current, []);

  return {
    stripRef,
    target,
    splitZone,
    draggingId,
    getDragGroup,
    handleDragStart,
    handleDragEnd,
    consumedByDrag,
  };
}
