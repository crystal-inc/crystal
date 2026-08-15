import type { WorkspaceDoc } from '@repo/workspace';
import { hasMod } from '@repo/shared';
import { useKeyDown, useMountEffect } from '@repo/shared/react';
import { useCallback, useRef } from 'react';
import { isTypingInInput } from '@/shared/utils/keyboard';
import { getCurrentCanvasEngine } from '@/features/editor/core/engine/currentCanvasEngine';

/**
 * Installs Cmd/Ctrl+Z / Cmd/Ctrl+Shift+Z / Ctrl+Y global listeners that call
 * `doc.undo.undo()` / `doc.undo.redo()`. Mount ONCE at the editor root.
 *
 * Skips every editable surface via the canonical `isTypingInInput` helper:
 * INPUT/TEXTAREA/SELECT plus any `contentEditable`. Inside the canvas PM
 * text editor (a contentEditable), Cmd+Z is rebound via the PM keymap
 * (text-editor/keymap.ts) so workspace undo still fires — the keymap path
 * runs before this listener and routes to the same `doc.undo.undo()`.
 * Canvas history waits for the active interaction to settle first, so a
 * threshold-authored creation can amend its exact history item before undo.
 */
export function useUndoKeyboard(doc: WorkspaceDoc): void {
  /**
   * Presses QUEUE behind one another rather than being dropped while a previous
   * one settles. Someone stepping back through history presses faster than the
   * canvas settles — key repeat alone is well inside that window — and every
   * press is a step they expect to get back. Serializing also keeps the pairing
   * intact: one `beginReset` per `endReset`, never interleaved.
   */
  const historyChain = useRef<Promise<void>>(Promise.resolve());
  /**
   * A queue outlives the keydown listener that filled it, so the links still
   * waiting when this unmounts would run against a torn-down engine and
   * document — a page switch or a closed workspace is exactly when a burst of
   * presses is still draining.
   */
  const detached = useRef(false);
  useMountEffect(() => () => {
    detached.current = true;
  });
  const runAfterInteractionSettlement = useCallback(
    (action: () => Promise<void>) => {
      const engine = getCurrentCanvasEngine();
      if (!engine) {
        void action().catch((error: unknown) => {
          console.error('[product] history action failed', error);
        });
        return;
      }

      historyChain.current = historyChain.current
        .then(async () => {
          if (detached.current) return;
          try {
            await engine.beginReset();
            await action();
          } finally {
            // Unfreeze even when settlement itself failed — the canvas must not
            // be left frozen by a history step that never happened.
            engine.endReset();
          }
        })
        .catch((error: unknown) => {
          console.error('[product] history settlement failed', error);
        });
    },
    [],
  );

  useKeyDown(useCallback((e: KeyboardEvent) => {
    if (isTypingInInput(e.target)) return;
    if (!hasMod(e)) return;
    if (e.key === 'z' && !e.shiftKey) {
      e.preventDefault();
      runAfterInteractionSettlement(() => doc.undo.undoAsync());
    } else if ((e.key === 'z' && e.shiftKey) || e.key === 'y') {
      e.preventDefault();
      runAfterInteractionSettlement(() => doc.undo.redoAsync());
    }
  }, [doc, runAfterInteractionSettlement]));
}
