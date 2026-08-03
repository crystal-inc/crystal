import { useCallback, type KeyboardEvent } from 'react';
import { usePanelContext } from '../context/PanelContext';

const KEYBOARD_RESIZE_STEP = 8;

/** Maps keyboard movement at the panel's inner edge to the shared resize action. */
export function usePanelResizeKeyboard() {
  const { state, actions, meta } = usePanelContext();

  return useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      let nextWidth: number;

      switch (event.key) {
        case 'ArrowLeft':
          nextWidth =
            state.width +
            (state.side === 'left'
              ? -KEYBOARD_RESIZE_STEP
              : KEYBOARD_RESIZE_STEP);
          break;
        case 'ArrowRight':
          nextWidth =
            state.width +
            (state.side === 'left'
              ? KEYBOARD_RESIZE_STEP
              : -KEYBOARD_RESIZE_STEP);
          break;
        case 'Home':
          nextWidth = meta.minWidth;
          break;
        case 'End':
          nextWidth = meta.maxWidth;
          break;
        default:
          return;
      }

      event.preventDefault();
      actions.resize(nextWidth);
    },
    [actions, meta.maxWidth, meta.minWidth, state.side, state.width],
  );
}
