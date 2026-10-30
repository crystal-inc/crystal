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
  const frameId = useFocusModeStore((state) => state.frameId);
  const device = useFocusModeStore((state) => state.device);
  const customWidth = useFocusModeStore((state) => state.customWidth);
  const history = useFocusModeStore((state) => state.history);
  const enter = useFocusModeStore((state) => state.enter);
  const exit = useFocusModeStore((state) => state.exit);
  const navigate = useFocusModeStore((state) => state.navigate);
  const back = useFocusModeStore((state) => state.back);
  const setDevice = useFocusModeStore((state) => state.setDevice);
  const setCustomWidth = useFocusModeStore((state) => state.setCustomWidth);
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
