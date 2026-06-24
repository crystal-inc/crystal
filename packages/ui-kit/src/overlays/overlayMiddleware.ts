import { offset, flip, shift, size, type Middleware } from './floating';
import { OVERLAY_VIEWPORT_PADDING } from './constants';

/**
 * Shared middleware preset so every anchored overlay fits the viewport
 * identically. `size` caps the floating element's height to the available
 * space (it scrolls inside) — this is what stops a tall popover (e.g. the
 * colour picker with its Advanced section open) from overflowing the bottom
 * edge. No hard-coded heights anywhere.
 */
export function overlayMiddleware({ gap = 4 }: { gap?: number } = {}): Middleware[] {
  return [
    offset(gap),
    flip({ padding: OVERLAY_VIEWPORT_PADDING }),
    shift({ padding: OVERLAY_VIEWPORT_PADDING }),
    size({
      padding: OVERLAY_VIEWPORT_PADDING,
      apply({ availableHeight, elements }) {
        elements.floating.style.maxHeight = `${Math.max(0, availableHeight)}px`;
      },
    }),
  ];
}
