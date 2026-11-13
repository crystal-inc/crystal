export const APP_SHELL_BAR_HEIGHT = 42;
export const APP_SHELL_FOREGROUND_Z_INDEX = 50;
/**
 * The titlebar's leading space for the window's own controls (the macOS
 * traffic lights), as a CSS length. The host owns whether they are on screen:
 * `--window-controls-reserve` is their width past `TITLEBAR_LEADING_INSET`,
 * and the host zeroes it while they are hidden (macOS full screen), so the
 * titlebar row moves into their place instead of leaving a gap.
 */
const WINDOW_CONTROLS_RESERVE = 'var(--window-controls-reserve, 77px)';
/** Where the titlebar row starts when the window shows no controls of its own. */
const TITLEBAR_LEADING_INSET = 12;
/** First titlebar item after the window controls (the back chevron). */
export const TITLEBAR_LEADING_OFFSET = `calc(${TITLEBAR_LEADING_INSET}px + ${WINDOW_CONTROLS_RESERVE})`;
/** Start of the titlebar row beside a left panel, past its back button and gap. */
export const TRAFFIC_LIGHT_RESERVE = `calc(${TITLEBAR_LEADING_INSET + 23}px + ${WINDOW_CONTROLS_RESERVE})`;
export const TITLEBAR_CONTROLS_GAP = 6;

/** Leading edge of the macOS traffic lights — mirrors `trafficLightPosition.x`
 *  in `apps/native/src-tauri/tauri.conf.json`. Change one and change the other. */
export const TRAFFIC_LIGHT_INSET = 18;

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
export const APP_NAVIGATION_SIDEBAR_WIDTH = 220;
export const CANVAS_SIDEBAR_DEFAULT_WIDTH = 240;
export const SIDEBAR_MIN_WIDTH = 180;
export const SIDEBAR_MAX_WIDTH = 400;
export const HISTORY_PANEL_DEFAULT_WIDTH = 240;
export const PROPERTIES_PANEL_DEFAULT_WIDTH = 264;

/** A work space docked beside the canvas. Wider than a panel because it holds a
 *  full surface (tokens: sets sidebar + list), narrower than half a window so
 *  the canvas it sits next to stays usable. */
export const WORK_SPACE_DEFAULT_WIDTH = 340;
export const WORK_SPACE_MIN_WIDTH = 300;
export const WORK_SPACE_MAX_WIDTH = 420;

export const SIDEBAR_OFFSET = 0;
export const RIGHT_PANEL_OFFSET = 12;
/**
 * The gutter the work space keeps on its leading edge, so whatever it holds —
 * Tokens, a chat, anything later — sits off the shell's edge by the same amount
 * the right panel does. A property of the SLOT, not of its occupant.
 */
export const WORK_SPACE_LEADING_INSET = RIGHT_PANEL_OFFSET;

export const RIGHT_PANEL_MODULE_RADIUS = 12;
export const WORK_SURFACE_CORNER_RADIUS = 12;
export const WORK_SURFACE_GUTTER = 6;

/**
 * The editor's work surface holds its canvases as PANES nested inside it
 * rather than drawing a canvas edge to edge: each pane is inset from the
 * surface's edges by this much, and two neighbouring panes keep the same
 * distance from each other, so one uniform margin of tray shows around and
 * between them.
 */
export const WORK_SURFACE_PANE_INSET = 6;

/**
 * The editor work surface's OUTER corner radius — the tray around the panes.
 * The panes keep the standard work-surface radius, so overlay cards sit in a
 * pane the way they always have, and the tray grows by the inset around them,
 * so the two curves share a centre and read as one container inside another.
 */
export const WORK_SURFACE_TRAY_RADIUS =
  WORK_SURFACE_CORNER_RADIUS + WORK_SURFACE_PANE_INSET;

/**
 * The inset a work surface's own CONTENT keeps from the surface's edge, and so
 * the column every collection on it lines up in.
 *
 * Exported because the titlebar sits ABOVE the surface and has to reach the
 * same column: its trailing action lands over the content's right edge, not
 * over the surface's. Read together with `WORK_SURFACE_GUTTER`, which is the
 * surface's own inset from the window.
 */
export const WORK_SURFACE_CONTENT_INSET = 24;
export const RIGHT_TRACK_PANEL_OFFSET = Math.max(
  0,
  RIGHT_PANEL_OFFSET - WORK_SURFACE_GUTTER,
);

/** The dashboard titlebar. Taller than the shell's standard row: its bar is
 *  the window's whole top strip (no tab band under it), so the standard 6px
 *  control inset put the brand and the call to action right against the
 *  window's edge. This height centres the same 30px controls with real air
 *  above and below instead. */
export const DASHBOARD_BAR_HEIGHT = 56;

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
