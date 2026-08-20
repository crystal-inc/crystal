export const APP_SHELL_BAR_HEIGHT = 42;
export const APP_SHELL_FOREGROUND_Z_INDEX = 50;
export const TRAFFIC_LIGHT_RESERVE = 112;
export const TITLEBAR_CONTROLS_GAP = 6;

/** Leading edge of the macOS traffic lights — mirrors `trafficLightPosition.x`
 *  in `apps/native/src-tauri/tauri.conf.json`. Change one and change the other. */
export const TRAFFIC_LIGHT_INSET = 24;

/**
 * Extra leading padding for a left-panel content root, so the panel's items
 * line up with the window controls above them instead of sitting short of
 * them.
 *
 * The content root already places an item's text 16px in — 8px of its own
 * inset plus the 8px the item spends on its horizontal padding, which belongs
 * to the hover pill and is meant to start outside the text. This closes the
 * remaining gap to the traffic lights.
 *
 * It is padding INSIDE the panel surface, never a margin outside it: an outer
 * gap lets the shell background through and reads as a grey stripe down the
 * window edge.
 */
export const LEFT_PANEL_CONTENT_INSET = TRAFFIC_LIGHT_INSET - 16;

export const NAVIGATION_PANEL_DEFAULT_WIDTH = 208;
export const CANVAS_SIDEBAR_DEFAULT_WIDTH = 240;
export const SIDEBAR_MIN_WIDTH = 180;
export const SIDEBAR_MAX_WIDTH = 400;
export const HISTORY_PANEL_DEFAULT_WIDTH = 240;
export const PROPERTIES_PANEL_DEFAULT_WIDTH = 264;

/** A work space docked beside the canvas. Wider than a panel because it holds a
 *  full surface (tokens: sets sidebar + list), narrower than half a window so
 *  the canvas it sits next to stays usable. */
export const WORK_SPACE_DEFAULT_WIDTH = 420;
export const WORK_SPACE_MIN_WIDTH = 320;
export const WORK_SPACE_MAX_WIDTH = 900;

export const SIDEBAR_OFFSET = 0;
export const RIGHT_PANEL_OFFSET = 12;
/**
 * The gutter the work space keeps on its leading edge, so whatever it holds —
 * Tokens, a chat, anything later — sits off the shell's edge by the same amount
 * the right panel does. A property of the SLOT, not of its occupant.
 */
export const WORK_SPACE_LEADING_INSET = RIGHT_PANEL_OFFSET;

export const RIGHT_PANEL_MODULE_RADIUS = 10;
export const WORK_SURFACE_CORNER_RADIUS = 10;
export const WORK_SURFACE_GUTTER = 6;
export const RIGHT_TRACK_PANEL_OFFSET = Math.max(
  0,
  RIGHT_PANEL_OFFSET - WORK_SURFACE_GUTTER,
);

/**
 * How far in from the work surface's TRAILING EDGE a right OVERLAY panel of
 * `width` reaches.
 *
 * An overlay panel keeps its own size out of the surface's layout on purpose —
 * the canvas stays whole and the panel floats over it — so the surface's box,
 * and every centre measured from it, runs on underneath the panel. Chrome that
 * lives INSIDE the surface and must stay clear of the panel therefore has to
 * convert between the two boxes, and the conversion is not just the panel's
 * width: the panel is inset from the SHELL's edge while the surface already
 * holds a gutter of its own at the same edge, so the surface has that much of
 * the distance covered before it starts.
 *
 * A `track` panel needs none of this — it takes the width out of the surface,
 * so there is nothing left to keep clear of.
 */
export function rightOverlayReachIntoWorkSurface(width: number): number {
  return Math.max(0, width + RIGHT_PANEL_OFFSET - WORK_SURFACE_GUTTER);
}

export const CONTROL_HEIGHT = 30;
export const CONTROL_ROW_INSET = (APP_SHELL_BAR_HEIGHT - CONTROL_HEIGHT) / 2;

export const RIGHT_CONTROLS_TOP = APP_SHELL_BAR_HEIGHT + CONTROL_ROW_INSET;
export const RIGHT_TRACK_CONTROLS_TOP = CONTROL_ROW_INSET;
export const RIGHT_PANEL_TOP = APP_SHELL_BAR_HEIGHT * 2;

/** A toolbar action's height — the shared Button's `h-7`. */
export const TOOLBAR_ACTION_HEIGHT = 28;
/** What a toolbar action leaves above itself inside its bar row. */
export const TOOLBAR_ACTION_ROW_INSET =
  (APP_SHELL_BAR_HEIGHT - TOOLBAR_ACTION_HEIGHT) / 2;

/**
 * The dashboard's right panel starts level with the action row's buttons — not
 * with the row itself, and not flush under the title separator, where it read as
 * glued to the bar above it.
 */
export const DASHBOARD_RIGHT_PANEL_TOP =
  APP_SHELL_BAR_HEIGHT + TOOLBAR_ACTION_ROW_INSET;
