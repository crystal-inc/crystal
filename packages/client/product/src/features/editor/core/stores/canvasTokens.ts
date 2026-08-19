/**
 * Whether the reader has ASKED for the canvas-side Tokens module.
 *
 * Visibility is NOT stored. The module stands in for the Tokens panel while
 * that panel is closed, so where it is shown follows from where the panel is —
 * storing both would let them disagree, and one of them would be wrong.
 *
 * What IS the reader's own is the ASK. This used to store the opposite — an
 * opt-out — which meant the module arrived on the canvas of every reader who
 * had never gone near Tokens, purely because the Tokens panel was closed, which
 * it is for almost everyone almost always. A stand-in for something nobody
 * asked for is just something nobody asked for.
 *
 * So `Send Tokens to the canvas` is what turns it on, the module's own ✕ turns
 * it off, and toggling an unrelated panel does neither.
 *
 * Persisted for the same reason panel collapse is: it is a working arrangement,
 * and rebuilding it after every reload is a chore the product should not hand
 * back.
 */

import { create } from 'zustand';
import { EDITOR_STORAGE_KEYS, editorStorage } from '../storage/editorStorage';

interface CanvasTokensState {
  readonly requested: boolean;
  /** The module's own close control. */
  dismiss(): void;
  /** Sending the Tokens to the canvas — an explicit request to see them. */
  reveal(): void;
}

function persist(requested: boolean): boolean {
  editorStorage.set(EDITOR_STORAGE_KEYS.canvasTokensRequested, requested);
  return requested;
}

export const useCanvasTokensStore = create<CanvasTokensState>((set) => ({
  requested: editorStorage.get<boolean>(
    EDITOR_STORAGE_KEYS.canvasTokensRequested,
    false,
  ),
  dismiss: () => set({ requested: persist(false) }),
  reveal: () => set({ requested: persist(true) }),
}));
