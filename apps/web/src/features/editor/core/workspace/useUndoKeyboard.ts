import type { WorkspaceDoc } from '@repo/workspace';
import { hasMod } from '@repo/shared';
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
    if (!hasMod(e)) return;
    if (e.key === 'z' && !e.shiftKey) {
      e.preventDefault();
      doc.undo.undo();
    } else if ((e.key === 'z' && e.shiftKey) || e.key === 'y') {
      e.preventDefault();
      doc.undo.redo();
    }
  }, [doc]));
}
