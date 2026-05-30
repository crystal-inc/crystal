import { create } from 'zustand';

/**
 * Session-local mirror of "is a non-null AI preview payload currently applied
 * to LocalScene?". Fed by `installPreviewConsumer` via its
 * `onPreviewActiveChange` callback. Consumed by the AutocompleteExperiment
 * mount in `App.tsx` to drive the key-hint chip's visibility.
 *
 * Not persisted, not in the document — purely a per-tab UI signal mirroring
 * the LocalScene overlay state.
 */
interface AiPreviewState {
  ghostVisible: boolean;
  setGhostVisible(visible: boolean): void;
}

export const useAiPreviewStore = create<AiPreviewState>((set) => ({
  ghostVisible: false,
  setGhostVisible: (ghostVisible) => set((s) => (s.ghostVisible === ghostVisible ? s : { ghostVisible, setGhostVisible: s.setGhostVisible })),
}));
