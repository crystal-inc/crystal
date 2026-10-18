import { create } from 'zustand';
import {
  getCurrentDoc,
  subscribeCurrentDoc,
} from '@/features/editor/core/engine/currentDoc';
import { useCanvasPreferencesStore } from '@/features/editor/core/stores/canvasPreferences';
import { isFocusDeviceId, type FocusDeviceId } from '../focusDevices';

export interface FocusModeState {
  /** The top-level frame shown in focus, or `null` when Focus mode is off. */
  readonly frameId: string | null;
  readonly device: FocusDeviceId;
  /** Frames navigated away from inside this focus session, oldest first. */
  readonly history: readonly string[];
}

export interface FocusModeActions {
  enter(frameId: string): void;
  exit(): void;
  navigate(frameId: string): void;
  back(): void;
  setDevice(device: FocusDeviceId): void;
}

/** The current workspace's remembered device; an unknown stored value is `'full'`. */
function preferredDevice(): FocusDeviceId {
  const stored =
    useCanvasPreferencesStore.getState().focusDevices[getCurrentDoc()?.id ?? ''];
  return isFocusDeviceId(stored) ? stored : 'full';
}

export const useFocusModeStore = create<FocusModeState & FocusModeActions>()(
  (set, get) => ({
    frameId: null,
    device: 'full',
    history: [],
    enter: (frameId) => set({ frameId, history: [], device: preferredDevice() }),
    // The device stays: it is the reader's choice, not part of the session.
    exit: () => set({ frameId: null, history: [] }),
    navigate: (frameId) => {
      const current = get().frameId;
      if (current === null) return;
      set({ frameId, history: [...get().history, current] });
    },
    back: () => {
      const { frameId, history } = get();
      if (frameId === null || history.length === 0) return;
      set({ frameId: history[history.length - 1]!, history: history.slice(0, -1) });
    },
    setDevice: (device) => {
      set({ device });
      const doc = getCurrentDoc();
      if (doc) useCanvasPreferencesStore.getState().setFocusDevice(doc.id, device);
    },
  }),
);

// Focus belongs to one document: publishing another one (or none) ends it. The
// FocusTwin owner ends it for a removed page or a deleted focused frame.
subscribeCurrentDoc(() => {
  if (useFocusModeStore.getState().frameId !== null)
    useFocusModeStore.getState().exit();
});
