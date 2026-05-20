// packages/renderer/src/config.ts

// Background
export const DOT_SPACING = 1;
export const DOT_RADIUS = 1;
export const DOT_LOD_THRESHOLD = 24;
export const DOT_MIN_SPACING = 4;
export const PIXEL_GRID_MIN_SPACING = 8;

// Selection
export const SELECTION_HANDLE_SIZE = 8;
export const SELECTION_ROTATE_ZONE = 20;

/** Screen-space tolerance (px) for hit-testing a slice's dashed outline. */
export const SLICE_OUTLINE_HIT_PX = 6;

// Corner radius
export const CORNER_RADIUS_HANDLE_RADIUS = 3.5;
export const CORNER_RADIUS_HANDLE_HIT = 6;
export const CORNER_RADIUS_MIN_SIZE = 40;

// Navigation
export const MIN_SCALE = 0.1;
export const MAX_SCALE = 100;
export const ZOOM_SENSITIVITY = 1.05;

// Interaction
export const MIN_SIZE = 1;
export const MIN_DRAG_THRESHOLD = 1;
export const FRAME_ENTER_DELAY = 40;
export { DROP_OVERLAP_THRESHOLD } from '@repo/engine/geometry';

// Snapping
export const SNAP_GUIDE_COLOR = 0xff3366;
export const SNAP_GUIDE_WIDTH = 1;

// Size label
export const SIZE_LABEL_OFFSET_Y = 8;
export const SIZE_LABEL_FONT_SIZE = 10;
export const SIZE_LABEL_BG_PADDING_X = 6;
export const SIZE_LABEL_BG_PADDING_Y = 2;
export const SIZE_LABEL_BG_RADIUS = 3;

// Container labels
export const CONTAINER_LABEL_OFFSET_Y = -20;
export const CONTAINER_LABEL_FONT_SIZE = 12;
export const CONTAINER_LABEL_COLOR = 0x999999;
export const MASK_FILL_COLOR = 0xffffff;

// Container labels — screen-space (will replace the world-space block above
// once `ContainerLabelRenderer` is wired in and the per-shape labels are
// stripped from FrameShape/SectionShape in the cut-over task).
export const CONTAINER_LABEL_GAP_PX = 6;
export const CONTAINER_LABEL_MIN_WIDTH_PX = 16;
export const CONTAINER_LABEL_COLOR_LIGHT = 0x555555;
export const CONTAINER_LABEL_COLOR_DARK = 0xb3b3b3;
export const CONTAINER_LABEL_HOVER_ALPHA = 0.7;

// Components
export const COMPONENT_SET_PADDING = 20;

// Layout
export const PANEL_WIDTH = 300;

// Text editing
export const CURSOR_BLINK_INTERVAL = 530;
export const DOUBLE_CLICK_THRESHOLD = 300;
