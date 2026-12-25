export const APP_SHELL_BAR_HEIGHT = 42;
export const APP_SHELL_FOREGROUND_Z_INDEX = 50;
/**
 * The titlebar's leading space for the window's own controls (the macOS
 * traffic lights), as a CSS length. The host owns whether they are on screen:
 * `--window-controls-reserve` is their width past `TITLEBAR_LEADING_INSET`,
 * and the host zeroes it while they are hidden (macOS full screen), so the
 * titlebar row moves into their place instead of leaving a gap.
 */
export const WINDOW_CONTROLS_RESERVE = 'var(--window-controls-reserve, 77px)';
/** Where the titlebar row starts when the window shows no controls of its own. */
const TITLEBAR_LEADING_INSET = 12;
/** First titlebar item after the window controls. */
export const TITLEBAR_LEADING_OFFSET = `calc(${TITLEBAR_LEADING_INSET}px + ${WINDOW_CONTROLS_RESERVE})`;

/** A card at the canvas's left: Layers, Tokens. */
export const LEFT_CARD_MIN_WIDTH = 180;
export const LEFT_CARD_MAX_WIDTH = 400;
export const PROPERTIES_PANEL_DEFAULT_WIDTH = 280;
/** How tall the inspector stands until the reader resizes it; it scrolls past this. */
export const PROPERTIES_PANEL_DEFAULT_HEIGHT = 520;
export const PROPERTIES_PANEL_MIN_HEIGHT = 160;

/** A work space docked beside the canvas. Wider than a panel because it holds a
 *  full surface (tokens: sets sidebar + list), narrower than half a window so
 *  the canvas it sits next to stays usable. */
export const WORK_SPACE_DEFAULT_WIDTH = 340;
export const WORK_SPACE_MIN_WIDTH = 300;
export const WORK_SPACE_MAX_WIDTH = 420;

/** The margin a floating card keeps from the canvas's edges: the container's own from the window's. */
export const RIGHT_PANEL_OFFSET = 6;
export const RIGHT_PANEL_MODULE_RADIUS = 10;
/** Between two cards over the canvas: their margin from its edges. */
export const PANEL_CARD_GAP = RIGHT_PANEL_OFFSET;
/** The row that heads a card over the canvas, and all of a closed one. */
const PANEL_CARD_HEADING_HEIGHT = 28;
/** A closed card is its name and its arrows; opening widens it to the reader's width. */
export const PANEL_CARD_CLOSED_WIDTH = 112;
export const WORK_SURFACE_CORNER_RADIUS = 12;
export const WORK_SURFACE_GUTTER = 6;

/**
 * The row along the top of the editor's container: the page's path and its
 * view controls, and beside it the chat's title. Both rows end in the hairline
 * that divides them from what they head, so the two lines meet as one. As tall
 * as a closed card over the canvas with its margin above and below, so beside
 * the chat's title such a card fits the row and their titles are on one line.
 */
export const WORK_SURFACE_HEADER_HEIGHT =
  PANEL_CARD_HEADING_HEIGHT + 2 * RIGHT_PANEL_OFFSET;

/**
 * Where the canvas sits in the editor's container: under the header row, and
 * flush with the container's other edges, which divide it from its neighbours
 * with a hairline instead of a margin.
 */
export const WORK_SURFACE_PANE_INSETS = {
  top: WORK_SURFACE_HEADER_HEIGHT,
  right: 0,
  bottom: 0,
  left: 0,
} as const;
/** The same while the header row is hidden: the canvas fills the container. */
export const WORK_SURFACE_BARE_PANE_INSETS = {
  ...WORK_SURFACE_PANE_INSETS,
  top: 0,
} as const;

export const CONTROL_HEIGHT = 30;

export const RIGHT_PANEL_TOP = APP_SHELL_BAR_HEIGHT * 2;
