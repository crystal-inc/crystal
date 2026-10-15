import { useCallback, useMemo, useState } from 'react';
import { useWindowEvent } from '@repo/shared/react';
import type { PageStripEntry } from '@repo/workspace';

export interface PageTabClickModifiers {
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly shiftKey: boolean;
}

/** Cmd/Shift selection over the tabs that are actually visible in the strip. */
export function usePageTabSelection(
  entries: readonly PageStripEntry[],
  collapsed: Readonly<Record<string, boolean>>,
) {
  const [rawSelectedIds, setSelectedIds] = useState<readonly string[]>([]);
  const [anchorId, setAnchorId] = useState<string | null>(null);

  const visibleOrder = useMemo(
    () =>
      entries.flatMap((entry) => {
        if (entry.kind === 'page') return [entry.page.id];
        return collapsed[entry.group.id]
          ? []
          : entry.pages.map((page) => page.id);
      }),
    [collapsed, entries],
  );
  const selectedSet = useMemo(() => new Set(rawSelectedIds), [rawSelectedIds]);
  const selectedIds = useMemo(
    () => visibleOrder.filter((id) => selectedSet.has(id)),
    [selectedSet, visibleOrder],
  );

  const clear = useCallback(() => {
    setSelectedIds([]);
    setAnchorId(null);
  }, []);

  const narrowTo = useCallback((pageId: string) => {
    setSelectedIds([pageId]);
    setAnchorId(pageId);
  }, []);

  useWindowEvent(
    'keydown',
    useCallback(
      (event: KeyboardEvent) => {
        if (event.key === 'Escape') clear();
      },
      [clear],
    ),
    selectedIds.length > 0,
  );

  const handleTabClick = useCallback(
    (pageId: string, modifiers: PageTabClickModifiers): boolean => {
      if (modifiers.metaKey || modifiers.ctrlKey) {
        setSelectedIds((selected) =>
          selected.includes(pageId)
            ? selected.filter((id) => id !== pageId)
            : // The first Cmd-click extends from the tab last clicked, as a
              // file list does, since a plain click leaves nothing selected.
              selected.length === 0 && anchorId !== null && anchorId !== pageId
              ? [anchorId, pageId]
              : [...selected, pageId],
        );
        setAnchorId(pageId);
        return true;
      }

      if (modifiers.shiftKey && anchorId !== null) {
        const from = visibleOrder.indexOf(anchorId);
        const to = visibleOrder.indexOf(pageId);
        if (from !== -1 && to !== -1) {
          const [lo, hi] = from <= to ? [from, to] : [to, from];
          setSelectedIds(visibleOrder.slice(lo, hi + 1));
          return true;
        }
      }

      // A plain click SELECTS nothing — it activates. The tab only anchors a
      // later Shift range. Leaving it selected would mark it the moment the
      // active page changed by any other route, and keep the mark until the
      // reader happened to click a tab again.
      setSelectedIds([]);
      setAnchorId(pageId);
      return false;
    },
    [anchorId, visibleOrder],
  );

  const isSelected = useCallback(
    (pageId: string) => selectedIds.includes(pageId),
    [selectedIds],
  );

  return { selectedIds, isSelected, handleTabClick, narrowTo, clear };
}
