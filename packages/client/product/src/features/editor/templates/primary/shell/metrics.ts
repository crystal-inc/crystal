/**
 * Geometry of the editor's docked shell — the titlebar band, the side panels,
 * and the canvas frame. ONE source so the pieces can't drift apart.
 */

/** Height of the desktop titlebar band, in px. The top bar, the left panel's
 *  reserved titlebar inset, and the floating titlebar controls all sit on this
 *  band. Mirrored in CSS as `--macos-titlebar-panel-inset` (`styles/index.css`)
 *  because that inset only applies under `.native-macos`. */
export const TITLEBAR_HEIGHT = 42;

/** Horizontal space reserved exclusively for the macOS traffic lights, in px.
 *  Titlebar controls start after it. Must clear the window's
 *  `trafficLightPosition` in `apps/native/src-tauri/tauri.conf.json`. */
export const TRAFFIC_LIGHT_RESERVE = 112;

/** Width of the floating titlebar controls cluster (sidebar toggle + back +
 *  forward), in px — three 28 px buttons. Top-bar content shifts past it while
 *  the left panel is collapsed. */
export const TITLEBAR_CONTROLS_WIDTH = 84;

/** Default width of the sidebar, in px. */
export const SIDEBAR_WIDTH = 240;

/** Default width of the inspector column, in px. Wider than the sidebar so a
 *  two-up input row (X / Y) has room for a trailing affordance — e.g. the
 *  constraints toggle sits beside Y instead of wrapping. Matches the mature-tool
 *  design panel being roomier than the document sidebar. */
export const INSPECTOR_WIDTH = 264;

/** The sidebar is docked directly to the viewport edge. */
export const SIDEBAR_OFFSET = 0;

/** Distance from the viewport edge to the floating inspector column, in px. */
export const INSPECTOR_OFFSET = 12;

/** Corner radius of a module inside the inspector stack, in px. Tighter than a
 *  standalone floating card — the modules read as one column, not as separate
 *  cards scattered over the canvas. */
export const INSPECTOR_MODULE_RADIUS = 10;

/** Corner radius of the canvas surface, in px. The native Metal layer rounds
 *  itself to the same value (`apps/native/src-tauri/src/platform/apple/layer.rs`),
 *  so the DOM mask and the native content agree on the silhouette. */
export const CANVAS_CORNER_RADIUS = 16;

/** Width of the shell background gutter left around the canvas, in px. */
export const CANVAS_GUTTER = 6;

/** Height of a chrome control tile — the zoom capsule, the inspector toggle,
 *  the top-bar resource chips and page tabs all share it. */
export const CONTROL_HEIGHT = 30;

/** Top of the inspector control row, in px: the titlebar band plus the canvas
 *  gutter, so the row lines up with the top of the canvas surface. */
export const INSPECTOR_CONTROLS_TOP = TITLEBAR_HEIGHT + CANVAS_GUTTER;

/** Top of the right inspector stack, in px — clears the control row above it. */
export const INSPECTOR_TOP_OFFSET =
  INSPECTOR_CONTROLS_TOP + CONTROL_HEIGHT + CANVAS_GUTTER;
