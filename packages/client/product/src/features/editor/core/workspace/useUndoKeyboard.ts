import type { WorkspaceDoc } from '@repo/workspace';
import {
  isInputOwnedEvent,
  matchesShortcut,
  type KeyCombo,
} from '@repo/shared';
import { useKeyDown } from '@repo/shared/react';
import { useCallback, useRef } from 'react';
import { getCurrentCanvasEngine } from '@/features/editor/core/engine/currentCanvasEngine';
import { runCanvasHistory } from '../operations/runCanvasHistory';

const UNDO: KeyCombo = { key: 'z', modifiers: ['ctrl'] };
const REDO: readonly KeyCombo[] = [
  { key: 'z', modifiers: ['ctrl', 'shift'] },
  { key: 'y', modifiers: ['ctrl'] },
];

/**
 * Installs Cmd/Ctrl+Z / Cmd/Ctrl+Shift+Z / Cmd/Ctrl+Y global listeners that call
 * `doc.undo.undo()` / `doc.undo.redo()`. Mount ONCE at the editor root.
 *
 * Skips every editable surface via the shared `isInputOwnedEvent` rule:
 * INPUT/TEXTAREA/SELECT plus any `contentEditable`. Inside the canvas PM
 * text editor (a contentEditable), Cmd+Z is rebound via the PM keymap
 * (text-editor/keymap.ts) so workspace undo still fires: the keymap path
 * runs before this listener and routes to the same `doc.undo.undo()`.
 * Canvas history waits for the active interaction to settle first, so a
 * threshold-authored creation can amend its exact history item before undo.
 */
export function useUndoKeyboard(
  doc: WorkspaceDoc,
  history?: { undo(): Promise<void>; redo(): Promise<void> },
): void {
  const historyPending = useRef(false);
  const run = useCallback(
    (action: 'undo' | 'redo') => {
      // Presses arriving while one is still settling are DROPPED, deliberately,
      // and not queued. Under lag the canvas has not visibly moved yet, so
      // someone pressing twenty times has seen nothing come back: queueing
      // would answer with twenty steps at once, far past what they were asking
      // to reach. One press, one step they can see, is the honest response.
      if (historyPending.current) return;
      historyPending.current = true;
      const operation = history
        ? history[action]()
        : runCanvasHistory({
            document: doc,
            engine: getCurrentCanvasEngine(),
            action,
          });
      void operation
        .catch((error: unknown) => {
          console.error('[product] history settlement failed', error);
        })
        .finally(() => {
          historyPending.current = false;
        });
    },
    [doc, history],
  );

  useKeyDown(
    useCallback(
      (e: KeyboardEvent) => {
        if (isInputOwnedEvent(e)) return;
        const undo = matchesShortcut(e, UNDO);
        if (!undo && !REDO.some((combo) => matchesShortcut(e, combo))) return;
        e.preventDefault();
        run(undo ? 'undo' : 'redo');
      },
      [run],
    ),
  );
}
