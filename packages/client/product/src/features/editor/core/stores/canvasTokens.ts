/**
 * Whether the reader has dismissed the canvas-side Tokens module.
 *
 * Visibility is NOT stored. The module stands in for the Tokens panel while
 * that panel is closed, so where it is shown follows from where the panel is —
 * storing both would let them disagree, and one of them would be wrong.
 *
 * What IS the reader's own is opting out: closing the module means "not this
 * session's work", and it should not come back on the next toggle of an
 * unrelated panel. Sending the Tokens to the canvas deliberately clears it,
 * because that act is a request to see them.
 *
 * Persisted for the same reason panel collapse is: it is a working arrangement,
 * and rebuilding it after every reload is a chore the product should not hand
 * back.
 */

import { create } from 'zustand';
import { EDITOR_STORAGE_KEYS, editorStorage } from '../storage/editorStorage';

interface CanvasTokensState {
  readonly dismissed: boolean;
  /** The module's own close control. */
  dismiss(): void;
  /** Sending the Tokens to the canvas — an explicit request to see them. */
  reveal(): void;
}

function persist(dismissed: boolean): boolean {
  editorStorage.set(EDITOR_STORAGE_KEYS.canvasTokensDismissed, dismissed);
  return dismissed;
}

export const useCanvasTokensStore = create<CanvasTokensState>((set) => ({
  dismissed: editorStorage.get<boolean>(
    EDITOR_STORAGE_KEYS.canvasTokensDismissed,
    false,
  ),
  dismiss: () => set({ dismissed: persist(true) }),
  reveal: () => set({ dismissed: persist(false) }),
}));
