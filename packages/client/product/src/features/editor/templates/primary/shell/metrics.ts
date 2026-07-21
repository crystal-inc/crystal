/**
 * Geometry of the editor's left shell — the icon rail, the main side panel, and
 * the collapsed workspace pill. ONE source so the pieces (rail, glass tray, panel
 * offset, pill width) can't drift.
 */

/** Inset of the whole left shell from the viewport edges (top/left/bottom), in
 *  px. The rail, the glass tray, and the pill all sit at this inset — keep them
 *  reading it from here so the shell never drifts off its corner. */
export const EDGE_INSET = 8;

/** Width of the icon rail, in px. The main panel offsets past it. */
export const RAIL_WIDTH = 72;

/** Gap between the rail and the main panel, in px. Small because the rail's and
 *  panel's white cards add their own `m-1` margins on top. */
export const RAIL_GAP = 2;

/** Default width of a side panel, in px. */
export const SIDE_PANEL_WIDTH = 240;

/** Default width of the RIGHT (properties) panel, in px. Wider than the left so
 *  a two-up input row (X / Y) has room for a trailing affordance — e.g. the
 *  constraints toggle sits beside Y instead of wrapping. Matches the mature-tool
 *  design panel being roomier than the layers panel. */
export const PROPERTIES_PANEL_WIDTH = 264;

/** Left inset of the main panel: rail at `left: EDGE_INSET` + its width + the rail↔panel gap. */
export const LEFT_PANEL_OFFSET = EDGE_INSET + RAIL_WIDTH + RAIL_GAP;

/** Width of the whole left cluster (rail + gap + panel), measured from the edge
 *  inset. The collapsed pill's own width is derived from this (see WorkspacePill),
 *  so collapsing reads as the rail + panel folding up into the pill. */
export const LEFT_CLUSTER_WIDTH = RAIL_WIDTH + RAIL_GAP + SIDE_PANEL_WIDTH;
