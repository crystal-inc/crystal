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
import {
  isTypingInInput,
  matchesShortcut,
  type KeyCombo,
} from '@/shared/utils/keyboard';
import { eligibleSceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';

const DUPLICATE_SHORTCUT: KeyCombo = { key: 'd', modifiers: ['ctrl'] };

export function useDuplicateKeyboard(): void {
  const handler = useCallback((e: KeyboardEvent) => {
    if (!matchesShortcut(e, DUPLICATE_SHORTCUT)) return;
    if (isTypingInInput(e.target)) return;
    e.preventDefault(); // suppress bookmark when keychord matches in canvas focus
    const ids = eligibleSceneSelectionNodeIds(
      useSelectionStore.getState().selection,
    );
    if (!ids || ids.size === 0) return;
    // An EXPECTED duplicate failure comes back as `{ ok: false }` and there is
    // nothing a shortcut can do with it. A PROGRAMMING error — no active graph
    // behind `requireGraph()` — throws out of the operation deliberately,
    // rather than being laundered into a duplicate failure, and this is the
    // fire-and-forget call site it would otherwise leave as an unhandled
    // rejection. Contain it here, where the choice not to await is made.
    void duplicateNodes({ nodeIds: [...ids] }).catch((error: unknown) => {
      console.error('[product] duplicate shortcut failed', error);
    });
  }, []);

  useKeyDown(handler, true, true);
}
