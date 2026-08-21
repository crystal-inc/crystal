import { useCallback, type KeyboardEvent } from 'react';
import { usePanelContext } from '../context/PanelContext';
import { panelAxis, panelGrowsPositive } from '../geometry';

const KEYBOARD_RESIZE_STEP = 8;

/** The two keys that move along each axis, in negative-then-positive order. */
const AXIS_KEYS = {
  x: { negative: 'ArrowLeft', positive: 'ArrowRight' },
  y: { negative: 'ArrowUp', positive: 'ArrowDown' },
} as const;

/** Maps keyboard movement at the panel's inner edge to the shared resize action. */
export function usePanelResizeKeyboard() {
  const { state, actions, meta } = usePanelContext();

  return useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      const keys = AXIS_KEYS[panelAxis(state.side)];
      // A key moves the pointer one way; whether that GROWS the panel depends
      // on which edge it is anchored to.
      const grows = panelGrowsPositive(state.side)
        ? KEYBOARD_RESIZE_STEP
        : -KEYBOARD_RESIZE_STEP;

      let nextSize: number;

      switch (event.key) {
        case keys.negative:
          nextSize = state.size - grows;
          break;
        case keys.positive:
          nextSize = state.size + grows;
          break;
        case 'Home':
          nextSize = meta.minSize;
          break;
        case 'End':
          nextSize = meta.maxSize;
          break;
        default:
          return;
      }

      event.preventDefault();
      actions.resize(nextSize);
    },
    [actions, meta.maxSize, meta.minSize, state.side, state.size],
  );
}
