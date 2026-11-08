import { create } from 'zustand';
import { observeFeature } from '@/features/product-analytics/core/observe';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  getCurrentDoc,
  subscribeCurrentDoc,
} from '@/features/editor/core/engine/currentDoc';
import { useCanvasPreferencesStore } from '@/features/editor/core/stores/canvasPreferences';
import { isFocusDeviceId, type FocusDeviceId } from '../focusDevices';
import { normalizeFocusWidth } from '../focusWidth';

export interface FocusModeState {
  /** The top-level frame shown in focus, or `null` when Focus mode is off. */
  readonly frameId: string | null;
  readonly device: FocusDeviceId;
  /** Session-local viewport width; never an authored frame edit. */
  readonly customWidth: number | null;
  /** Frames navigated away from inside this focus session, oldest first. */
  readonly history: readonly string[];
}

export interface FocusModeActions {
  enter(frameId: string): void;
  exit(): void;
  navigate(frameId: string): void;
  back(): void;
  setDevice(device: FocusDeviceId): void;
  setCustomWidth(width: number | null): void;
}

/** The current workspace's remembered device; an unknown stored value is `'full'`. */
function preferredDevice(doc: WorkspaceDoc | null): FocusDeviceId {
  const stored =
    useCanvasPreferencesStore.getState().focusDevices[doc?.id ?? ''];
  return isFocusDeviceId(stored) ? stored : 'full';
}

export function createFocusModeStore(getDocument: () => WorkspaceDoc | null) {
  return create<FocusModeState & FocusModeActions>()((set, get) => ({
    frameId: null,
    device: 'full',
    customWidth: null,
    history: [],
    enter: (frameId) => {
      observeFeature('focus-mode');
      set({
        frameId,
        history: [],
        device: preferredDevice(getDocument()),
        customWidth: null,
      });
    },
    // The device stays: it is the reader's choice, not part of the session.
    exit: () => set({ frameId: null, history: [], customWidth: null }),
    navigate: (frameId) => {
      const current = get().frameId;
      if (current === null) return;
      set({ frameId, history: [...get().history, current] });
    },
    back: () => {
      const { frameId, history } = get();
      if (frameId === null || history.length === 0) return;
      set({
        frameId: history[history.length - 1]!,
        history: history.slice(0, -1),
      });
    },
    setDevice: (device) => {
      set({ device, customWidth: null });
      const doc = getDocument();
      if (doc)
        useCanvasPreferencesStore.getState().setFocusDevice(doc.id, device);
    },
    setCustomWidth: (width) => {
      if (get().frameId === null) return;
      if (width === null) {
        set({ customWidth: null });
        return;
      }
      const customWidth = normalizeFocusWidth(width);
      if (customWidth !== null) set({ customWidth });
    },
  }));
}

export const useFocusModeStore = createFocusModeStore(getCurrentDoc);

/**
 * Ties Focus mode to the document an editor mounted. While installed, a
 * different document becoming current (or none) ends Focus; uninstalling — the
 * editor for `doc` going away — ends it too. Returns the uninstall function.
 * Page removal and deletion of the focused frame are the FocusTwin owner's.
 */
export function installFocusModeDocumentScope(doc: WorkspaceDoc): () => void {
  const exitIfFocused = (): void => {
    if (useFocusModeStore.getState().frameId !== null)
      useFocusModeStore.getState().exit();
  };
  const stop = subscribeCurrentDoc(() => {
    if (getCurrentDoc() !== doc) exitIfFocused();
  });
  return () => {
    stop();
    exitIfFocused();
  };
}
