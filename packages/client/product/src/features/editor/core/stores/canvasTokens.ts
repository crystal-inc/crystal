/**
 * Whether the read-only Tokens module is shown beside the canvas.
 *
 * A store rather than context because the two ends sit in different features:
 * the control that toggles it belongs to the Tokens panel, and the module it
 * shows belongs to the editor's canvas sidebar. Neither should have to reach
 * through the other, and the editor template is not the Tokens panel's to
 * import.
 *
 * Persisted for the same reason panel collapse is: it is a working
 * arrangement, and rebuilding it after every reload is a chore the product
 * should not hand back.
 */

import { create } from 'zustand';
import { EDITOR_STORAGE_KEYS, editorStorage } from '../storage/editorStorage';

interface CanvasTokensState {
  readonly shown: boolean;
  toggle(): void;
}

export const useCanvasTokensStore = create<CanvasTokensState>((set, get) => ({
  shown: editorStorage.get<boolean>(EDITOR_STORAGE_KEYS.canvasTokensShown, false),
  toggle: () => {
    const shown = !get().shown;
    editorStorage.set(EDITOR_STORAGE_KEYS.canvasTokensShown, shown);
    set({ shown });
  },
}));
