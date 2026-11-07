import { useCallback, useSyncExternalStore } from 'react';
import {
  getCanvasViewPresentation,
  subscribeCanvasViewPresentation,
} from '../engine/canvasViewPresentation';
import { useCanvasPorts } from './useCanvasState';
import type { CanvasSession } from '../workspace/canvasSession';

/** View controls follow the rendered selection, including read-only presentations. */
export function useCanvasViewSelection(session?: CanvasSession) {
  const local = useCanvasPorts();
  const selection = session?.binding.state.selection ?? local.selection;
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
