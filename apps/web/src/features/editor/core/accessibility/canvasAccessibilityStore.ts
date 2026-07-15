import { create } from 'zustand';
import {
  editorStorage,
  EDITOR_STORAGE_KEYS,
} from '@/features/editor/core/storage/editorStorage';

interface CanvasAccessibilityState {
  enabled: boolean;
  setEnabled: (enabled: boolean) => void;
}

export const useCanvasAccessibilityStore = create<CanvasAccessibilityState>((set) => ({
  enabled: editorStorage.get(EDITOR_STORAGE_KEYS.canvasAccessibility, false),
  setEnabled: (enabled) => {
    editorStorage.set(EDITOR_STORAGE_KEYS.canvasAccessibility, enabled);
    set({ enabled });
  },
}));
