import { create } from 'zustand';

interface InspirationState {
  active: boolean;
  /** The user's main design frame (stays put — the rail is presence-driven). */
  mainFrameId: string | null;

  /** Activate the session for the given main frame. */
  open: (mainFrameId: string) => void;
  /** Reset to inactive/empty. */
  close: () => void;
}

export const useInspirationStore = create<InspirationState>((set) => ({
  active: false,
  mainFrameId: null,

  open: (mainFrameId) => set({ active: true, mainFrameId }),

  close: () => set({ active: false, mainFrameId: null }),
}));
