export { Portal } from './Portal';
export { ContextMenu } from './context-menu/ContextMenu';
export { useContextMenu } from './context-menu/useContextMenu';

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
export { clampOffscreen, type ClampOffscreenInput } from './drag/clampOffscreen';
export { useDragBounds, type UseDragBoundsOptions } from './drag/useDragBounds';
export { DragBounds } from './drag/DragBounds';
