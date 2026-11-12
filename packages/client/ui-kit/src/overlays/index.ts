export { ContextMenu } from './context-menu/ContextMenu';
export { Tooltip, TooltipSizeProvider, type TooltipProps } from './Tooltip';
export {
  OverlayProvider,
  OverlayPortal,
  useOverlayDismissCapture,
} from './OverlayProvider';
export { useOverlayInteractions } from './useOverlayInteractions';

// Floating-UI-backed overlay subsystem. `floating.ts` is the single dependency
// boundary — consumers (ui-kit AND apps/web features) import these, never
// `@floating-ui/react` directly.
export * from './floating';
export { OVERLAY_VIEWPORT_PADDING, MAX_OFFSCREEN_RATIO } from './constants';
export { overlayMiddleware } from './overlayMiddleware';
export {
  useOverlay,
  type OverlayAnchor,
  type UseOverlayOptions,
  type UseOverlayReturn,
} from './useOverlay';
export {
  clampOffscreen,
  type ClampOffscreenInput,
} from './drag/clampOffscreen';
export { holdDragCursor } from './drag/dragCursor';
export { useDragBounds, type UseDragBoundsOptions } from './drag/useDragBounds';
export { DragBounds } from './drag/DragBounds';
