import type { OverlayVirtualAnchor } from '../overlays/useOverlay';

/**
 * Creates a live virtual reference that keeps a colour picker aligned with its
 * trigger vertically while pinning it to the inspector sidecar's left edge.
 */
export function createColorPickerAnchor(
  trigger: HTMLElement,
  sidecarBoundary: HTMLElement | null,
): HTMLElement | OverlayVirtualAnchor {
  if (!sidecarBoundary) return trigger;

  return {
    contextElement: trigger,
    getBoundingClientRect() {
      const triggerRect = trigger.getBoundingClientRect();
      const sidecarRect = sidecarBoundary.getBoundingClientRect();
      return new DOMRect(
        sidecarRect.left,
        triggerRect.top,
        0,
        triggerRect.height,
      );
    },
  };
}
