import { create } from 'zustand';
import {
  editorStorage,
  EDITOR_STORAGE_KEYS,
} from '@/features/editor/core/storage/editorStorage';

interface CanvasAccessibilityState {
  enabled: boolean;
  setEnabled: (enabled: boolean) => void;
}

// TODO(architecture): Migrate every `apps/web` Zustand store to a domain-owned
// vanilla `createStore` with named mutation actions, narrow React selectors, and
// one canonical source for each fact. Keep coordinators/resources outside state
// and retain bespoke subscriptions only for true event streams/domain protocols;
// do not remove this TODO until the complete Zustand inventory has been audited.
export const useCanvasAccessibilityStore = create<CanvasAccessibilityState>(
  (set) => ({
    enabled: editorStorage.get(EDITOR_STORAGE_KEYS.canvasAccessibility, false),
    setEnabled: (enabled) => {
      editorStorage.set(EDITOR_STORAGE_KEYS.canvasAccessibility, enabled);
      set({ enabled });
    },
  }),
);
