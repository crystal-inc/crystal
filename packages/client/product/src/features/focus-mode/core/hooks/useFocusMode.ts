import { useStore } from 'zustand';
import { useOptionalCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import {
  useFocusModeStore,
  type FocusModeActions,
  type FocusModeState,
} from '@/features/focus-mode/core/stores/focusMode';

/**
 * Reactive read + write of Focus mode. Components consume this instead of the
 * store (house rule). One selector per field so a change to one re-renders
 * without subscribing the whole store; the actions are stable.
 */
export function useFocusMode(): FocusModeState & FocusModeActions {
  const focusMode = useOptionalCanvasSession()?.focusMode ?? useFocusModeStore;
  const frameId = useStore(focusMode, (state) => state.frameId);
  const device = useStore(focusMode, (state) => state.device);
  const customWidth = useStore(focusMode, (state) => state.customWidth);
  const history = useStore(focusMode, (state) => state.history);
  const enter = useStore(focusMode, (state) => state.enter);
  const exit = useStore(focusMode, (state) => state.exit);
  const navigate = useStore(focusMode, (state) => state.navigate);
  const back = useStore(focusMode, (state) => state.back);
  const setDevice = useStore(focusMode, (state) => state.setDevice);
  const setCustomWidth = useStore(focusMode, (state) => state.setCustomWidth);
  return {
    frameId,
    device,
    customWidth,
    history,
    enter,
    exit,
    navigate,
    back,
    setDevice,
    setCustomWidth,
  };
}
