import { useCallback, useSyncExternalStore } from 'react';
import {
  getCanvasViewPresentation,
  subscribeCanvasViewPresentation,
} from '../engine/canvasViewPresentation';
import { useCanvasPorts } from './useCanvasState';

/** View controls follow the rendered selection, including read-only presentations. */
export function useCanvasViewSelection() {
  const { selection } = useCanvasPorts();
  const subscribe = useCallback(
    (notify: () => void) => {
      const stopSelection = selection.subscribe(notify);
      const stopPresentation = subscribeCanvasViewPresentation(
        selection,
        notify,
      );
      return () => {
        stopSelection();
        stopPresentation();
      };
    },
    [selection],
  );
  const snapshot = useCallback(
    () =>
      (getCanvasViewPresentation(selection)?.selection ?? selection).getState()
        .selection,
    [selection],
  );
  return useSyncExternalStore(subscribe, snapshot);
}
