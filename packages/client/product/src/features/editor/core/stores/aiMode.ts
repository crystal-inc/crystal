import { create } from 'zustand';

/**
 * AI mode — session-local toggle for the editor's AI experience.
 *
 * Per-user, transient (not in the document): it's "what I'm currently doing
 * in my tab", so it lives in Zustand, not the WorkspaceDoc. Shared between the
 * toolbar (which toggles it) and the left-panel logo header (which colors the
 * logo: pink when on, blue when off).
 */
interface AiModeState {
  aiActive: boolean;
  setAiActive: (active: boolean) => void;
  toggleAiActive: () => void;
}

export const useAiModeStore = create<AiModeState>((set) => ({
  aiActive: false,
  setAiActive: (aiActive) => set({ aiActive }),
  toggleAiActive: () => set((s) => ({ aiActive: !s.aiActive })),
}));
