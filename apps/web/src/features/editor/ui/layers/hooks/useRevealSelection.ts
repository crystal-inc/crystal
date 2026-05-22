import { useMountEffect } from '@repo/shared/react';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { useLayersContext } from '../context/LayersContext';

/**
 * On every selection change, reveal the (first) selected node's row in the
 * layers panel: expand collapsed ancestors so the row is in the tree, then
 * `scrollIntoView({ block: 'nearest' })` after one frame to land it in the
 * visible scroll area. No-op when the row is already visible.
 *
 * Uses `useMountEffect` (project's documented escape hatch for subscribing
 * to a pub/sub on mount and unsubscribing on unmount) — `useEffect` is
 * forbidden outside this hook.
 */
export function useRevealSelection(): void {
  const { actions: { setCollapsedIds } } = useLayersContext();

  useMountEffect(() => {
    return useSelectionStore.subscribe((state, prev) => {
      if (state.selectedIds === prev.selectedIds) return;
      const ids = state.selectedIds;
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
        const el = document.querySelector(`[data-layer-id="${escaped}"]`);
        if (el && typeof el.scrollIntoView === 'function') {
          el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        }
      });
    });
  });
}
