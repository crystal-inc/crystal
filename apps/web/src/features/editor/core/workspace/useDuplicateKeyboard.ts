/**
 * Installs a global Cmd/Ctrl+D listener that duplicates the currently
 * selected nodes in place. Mount ONCE at the editor root next to
 * `useUndoKeyboard`.
 *
 * Skips when focus is on an editable element (inputs, textareas,
 * contenteditable regions) so typing in panels doesn't trigger duplication.
 */

import { useRef } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { duplicateNodes } from '@/features/editor/core/operations/duplicateNodes';

export function useDuplicateKeyboard(): void {
  // Keep a stable ref to the latest selection so the listener registered
  // once at mount always reads the current ids without re-subscribing.
  const selectedIdsRef = useRef<Set<string>>(useSelectionStore.getState().selectedIds);

  useMountEffect(() => {
    // Track selection changes via the store subscription.
    const unsub = useSelectionStore.subscribe((s) => {
      selectedIdsRef.current = s.selectedIds;
    });

    const handler = (e: KeyboardEvent) => {
      const isMeta = e.metaKey || e.ctrlKey;
      if (!isMeta || (e.key !== 'd' && e.key !== 'D')) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      e.preventDefault(); // Always suppress bookmark when keychord matches in canvas focus
      const ids = selectedIdsRef.current;
      if (ids.size === 0) return;
      void duplicateNodes({ nodeIds: [...ids] });
    };

    window.addEventListener('keydown', handler, true);
    return () => {
      window.removeEventListener('keydown', handler, true);
      unsub();
    };
  });
}
