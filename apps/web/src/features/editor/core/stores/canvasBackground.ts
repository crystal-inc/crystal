/**
 * Canvas background (pattern + color) used by the renderer's background
 * layer. Client-local for now — the new `@repo/workspace` doesn't yet ship
 * a `workspace.settings` structure so canvas-background can't round-trip
 * through the Y.Doc. Exposing it as a standalone Zustand store keeps the
 * UI fully functional until the doc gains a settings surface.
 */

import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type CanvasBackgroundPattern = 'dots' | 'plain';

export interface CanvasBackground {
  pattern: CanvasBackgroundPattern;
  color: string;
}

const DEFAULT_CANVAS_BACKGROUND: CanvasBackground = {
  pattern: 'dots',
  color: '#f6f7f8',
};

interface CanvasBackgroundState {
  background: CanvasBackground;
  setBackground: (partial: Partial<CanvasBackground>) => void;
}

export const useCanvasBackgroundStore = create<CanvasBackgroundState>()(
  persist(
    (set) => ({
      background: { ...DEFAULT_CANVAS_BACKGROUND },
      setBackground: (partial) =>
        set((state) => ({ background: { ...state.background, ...partial } })),
    }),
    { name: 'canvas-background' },
  ),
);
