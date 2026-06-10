import { create } from 'zustand';

/**
 * Session-local UI state for the AI chat panel (⌘J). Just open/closed — the
 * conversation itself lives in `@ai-sdk/react`'s `useChat` (via `useAIChat`),
 * and provider/key settings live in `aiSettings`. Per-user/transient, so it
 * belongs in Zustand, not the document.
 */
interface AiChatPanelState {
  open: boolean;
  setOpen: (open: boolean) => void;
  toggle: () => void;
}

export const useAiChatPanelStore = create<AiChatPanelState>((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
  toggle: () => set((s) => ({ open: !s.open })),
}));
