import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { DEFAULT_VIEWPORT, type ViewportState } from '@repo/engine/geometry';

interface ViewportStore extends ViewportState {
  setViewport: (partial: Partial<ViewportState>) => void;
  resetViewport: () => void;
}

export const useViewportStore = create<ViewportStore>()(
  persist(
    (set) => ({
      ...DEFAULT_VIEWPORT,

      setViewport: (partial) => set((state) => ({ ...state, ...partial })),
      resetViewport: () => set(DEFAULT_VIEWPORT),
    }),
    {
      name: 'designer-viewport',
    },
  ),
);
