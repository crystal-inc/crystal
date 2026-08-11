import { useMountEffect } from '@repo/shared/react';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { useLayersContext } from '../context/LayersContext';
import { sceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';

/**
 * On every selection change, reveal the (first) selected node's row in the
 * layers panel: expand collapsed ancestors so the row is in the tree, then
 * adjust only the Layers scroll container after one frame to place the row
 * near the middle of its visible area. Assigning that container's `scrollTop`
 * directly avoids `scrollIntoView`, which can also scroll the application
 * document while walking the target's full ancestor chain.
 *
 * Uses `useMountEffect` (project's documented escape hatch for subscribing
 * to a pub/sub on mount and unsubscribing on unmount) — `useEffect` is
 * forbidden outside this hook.
 */
export function useRevealSelection(): void {
  const {
    actions: { setCollapsedIds },
    meta: { scrollContainerRef },
  } = useLayersContext();

  useMountEffect(() => {
    return useSelectionStore.subscribe((state, prev) => {
      if (state.selection === prev.selection) return;
      const ids = sceneSelectionNodeIds(state.selection);
      if (ids.size === 0) return;
      const targetId = ids.values().next().value;
      if (!targetId) return;

      const ancestors = requireGraph().getAncestors(targetId).map((n) => n.id);
      if (ancestors.length > 0) {
        setCollapsedIds((prev) => {
          const next = new Set(prev);
          let changed = false;
          for (const aid of ancestors) if (next.delete(aid)) changed = true;
          return changed ? next : prev;
        });
      }

      requestAnimationFrame(() => {
        // jsdom (test env) lacks both global `CSS` and `scrollIntoView`
        // on HTMLElement — guard so the test runner doesn't surface noise
        // as uncaught exceptions. Node ids in this codebase don't contain
        // CSS-significant chars, so the raw-id fallback is safe.
        const escaped = typeof CSS !== 'undefined' ? CSS.escape(targetId) : targetId;
        const el = document.querySelector<HTMLElement>(
          `[data-layer-id="${escaped}"]`,
        );
        const scrollContainer = scrollContainerRef?.current;
        if (!el || !scrollContainer) return;

        const containerRect = scrollContainer.getBoundingClientRect();
        const elementRect = el.getBoundingClientRect();
        const elementCenterInContent =
          elementRect.top -
          containerRect.top +
          scrollContainer.scrollTop +
          elementRect.height / 2;
        scrollContainer.scrollTop = Math.max(
          0,
          elementCenterInContent - scrollContainer.clientHeight / 2,
        );
      });
    });
  });
}
