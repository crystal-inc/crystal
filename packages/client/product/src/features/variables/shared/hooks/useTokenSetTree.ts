import { useCallback, useMemo, useState } from 'react';
import {
  useOrderedSets,
  useSetOrder,
  useVariableActions,
} from '@/features/editor/core/variables';
import { useSetsDrag } from './useSetsDrag';
import { buildSetsTree, type SetsTreeNode } from '../setsTree';
import { hasCollapsedAncestor } from '../domain/pathUtils';
import { runNotifiedAction } from '../domain/runNotifiedAction';

interface UseTokenSetTreeOptions {
  /** When provided, only Sets whose id is a key are listed. */
  readonly visibleSetIds?: ReadonlySet<string> | undefined;
}

/**
 * The Token Sets list, shared by the basic panel and the advanced manager.
 *
 * Both surfaces show the SAME thing — the canonical cascade order, rendered as
 * the `/`-derived folder tree with collapsible folders and drag-to-reorder —
 * and differ only in chrome. Keeping one derivation is what makes "the same
 * status semantics and actions are available in the basic panel and advanced
 * manager" true by construction rather than by two implementations agreeing.
 *
 * Reorder is exposed twice over ONE canonical command: `drag` for the pointer
 * gesture and `moveSet` for a menu/keyboard affordance, because a drag-only
 * reorder is unreachable without a pointer.
 */
export function useTokenSetTree({
  visibleSetIds,
}: UseTokenSetTreeOptions = {}) {
  const orderedSets = useOrderedSets();
  const setOrder = useSetOrder();
  const { reorderVariableSets } = useVariableActions();

  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

  // Reorder is ONE command with two affordances, so it is also one failure
  // path: the drag commit reports a rejection exactly as the menu does.
  const reorder = useCallback(
    (next: string[]) => {
      void runNotifiedAction('reorder Token Sets', () =>
        reorderVariableSets(next),
      );
    },
    [reorderVariableSets],
  );

  // Fresh-order getter for the drag-end commit. No ref/identity-stability
  // dance: `DragProvider` reads `onDragEnd` through its own `callbacksRef`, so
  // a getter that changes each render never churns the drag manager.
  const getSetOrder = useCallback(() => setOrder, [setOrder]);
  const drag = useSetsDrag(reorder, getSetOrder);

  const listedSets = useMemo(
    () =>
      orderedSets.filter((set) => !visibleSetIds || visibleSetIds.has(set.id)),
    [orderedSets, visibleSetIds],
  );

  const tree = useMemo(
    () => buildSetsTree(listedSets.map(({ id, name }) => ({ id, name }))),
    [listedSets],
  );

  const toggleFolder = useCallback((path: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }, []);

  // A node is hidden when ANY strict ancestor path is collapsed. For a leaf,
  // its own `parentPath` being collapsed also hides it (the parent folder
  // wrapping its children).
  const visibleNodes: readonly SetsTreeNode[] = tree.filter((node) => {
    const path = node.kind === 'folder' ? node.path : node.parentPath;
    if (!path) return true;
    if (node.kind === 'leaf' && collapsed.has(path)) return false;
    return !hasCollapsedAncestor(path, collapsed, '/');
  });

  /** Move one Set by `delta` places in the canonical cascade order. */
  const moveSet = useCallback(
    (setId: string, delta: -1 | 1) => {
      const next = [...setOrder];
      const from = next.indexOf(setId);
      const to = from + delta;
      if (from === -1 || to < 0 || to >= next.length) return;
      const [moved] = next.splice(from, 1);
      if (!moved) return;
      next.splice(to, 0, moved);
      reorder(next);
    },
    [reorder, setOrder],
  );

  return {
    setOrder,
    visibleNodes,
    isFolderCollapsed: (path: string) => collapsed.has(path),
    toggleFolder,
    moveSet,
    drag,
  };
}
