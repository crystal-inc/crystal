export { ContextMenu } from './context-menu/ContextMenu';
export {
  FieldTooltip,
  Tooltip,
  TooltipSizeProvider,
  type TooltipProps,
} from './Tooltip';
export {
  OverlayProvider,
  OverlayPortal,
  useOverlayDismissCapture,
} from './OverlayProvider';
export { useOverlayInteractions } from './useOverlayInteractions';
export { FIELD_MENU_ROW_CLASS_NAME, FieldMenu, menuSide } from './FieldMenu';
export {
  enclosingField,
  fieldMenuRowHeight,
  fieldMenuSize,
} from './fieldMenuPlacement';
export { MenuCard } from './MenuCard';
export { MenuRow } from './MenuRow';
export { MenuSearch } from './MenuSearch';
export {
  MENU_ICON_CLASS_NAME,
  MENU_LABEL_CLASS_NAME,
  MENU_LAYER_CLASS_NAME,
  MENU_NOTE_CLASS_NAME,
  MENU_SEPARATOR_CLASS_NAME,
  MENU_TRAILING_CLASS_NAME,
  menuRowClassName,
} from './menuStyles';

// Floating-UI-backed overlay subsystem. `floating.ts` is the single dependency
// boundary: consumers (ui-kit AND apps/web features) import these, never
// `@floating-ui/react` directly.
export * from './floating';
export { OVERLAY_VIEWPORT_PADDING, MAX_OFFSCREEN_RATIO } from './constants';
export { capHeightOnly, overlayMiddleware } from './overlayMiddleware';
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
