/**
 * Installs Cmd/Ctrl+Z / Cmd/Ctrl+Shift+Z / Ctrl+Y global listeners that call
 * `doc.undo.undo()` / `doc.undo.redo()`. Mount ONCE at the editor root.
 *
 * Skips form inputs (INPUT/TEXTAREA) so typing in the properties / layers
 * panels keeps native undo. The canvas PM editor (contenteditable DIV) is
 * intentionally NOT skipped — PM doesn't ship its own history plugin in our
 * setup, so we forward Cmd+Z to workspace undo, which batches consecutive
 * keystrokes via Yjs UndoManager's captureTimeout (500 ms by default).
 */

import type { WorkspaceDoc } from '@repo/workspace';
import { useKeyDown } from '@repo/shared/react';
import { useCallback } from 'react';
import { isTypingInInput } from '@/shared/utils/keyboard';

/**
 * Installs Cmd/Ctrl+Z / Cmd/Ctrl+Shift+Z / Ctrl+Y global listeners that call
 * `doc.undo.undo()` / `doc.undo.redo()`. Mount ONCE at the editor root.
 *
 * Skips every editable surface via the canonical `isTypingInInput` helper:
 * INPUT/TEXTAREA/SELECT plus any `contentEditable`. Inside the canvas PM
 * text editor (a contentEditable), Cmd+Z is rebound via the PM keymap
 * (text-editor/keymap.ts) so workspace undo still fires — the keymap path
 * runs before this listener and routes to the same `doc.undo.undo()`.
 */
export function useUndoKeyboard(doc: WorkspaceDoc): void {
  useKeyDown(useCallback((e: KeyboardEvent) => {
    if (isTypingInInput(e.target)) return;
    const meta = e.metaKey || e.ctrlKey;
    if (!meta) return;
    if (e.key === 'z' && !e.shiftKey) {
      e.preventDefault();
      doc.undo.undo();
    } else if ((e.key === 'z' && e.shiftKey) || e.key === 'y') {
      e.preventDefault();
      doc.undo.redo();
    }
  }, [doc]));
}
