/**
 * Installs a global Cmd/Ctrl+D listener that duplicates the currently
 * selected nodes in place. Mount ONCE at the editor root next to
 * `useUndoKeyboard`.
 *
 * Skips when focus is on an editable element (inputs, textareas,
 * contenteditable regions) so typing in panels doesn't trigger duplication.
 */

import { useCallback } from 'react';
import { useKeyDown } from '@repo/shared/react';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { duplicateNodes } from '@/features/editor/core/operations/duplicateNodes';

export function useDuplicateKeyboard(): void {
  const handler = useCallback((e: KeyboardEvent) => {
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
    e.preventDefault(); // suppress bookmark when keychord matches in canvas focus
    const ids = useSelectionStore.getState().selectedIds;
    if (ids.size === 0) return;
    void duplicateNodes({ nodeIds: [...ids] });
  }, []);

  useKeyDown(handler, true, true);
}
