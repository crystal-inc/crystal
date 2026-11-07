import {
  CONTROL_ROW_INSET,
  TOOLBAR_ACTION_HEIGHT,
} from '@/shared/app-shell/metrics';
import type { PaneRect } from './workSurfacePanes';

const PANEL_IDS = ['space-1', 'space-2', 'space-3'] as const;
export const FIRST_PANEL_SPACE_PANE = PANEL_IDS[0];
export const SECOND_PANEL_SPACE_PANE = PANEL_IDS[1];
// The pane already supplies the top inset; the strip keeps the same gap below.
export const PANEL_SPACE_TAB_HEIGHT = TOOLBAR_ACTION_HEIGHT + CONTROL_ROW_INSET;

export type PanelSpacePaneId = (typeof PANEL_IDS)[number];
export type PanelSpaceSplit = Readonly<{ left?: number; top?: number }>;
export type PanelSpaceSplitSide = keyof PanelSpaceSplit;

export function isPanelSpacePane(id: string): id is PanelSpacePaneId {
  return PANEL_IDS.some((panelId) => panelId === id);
}

export function nextPanelSpacePane(panes: readonly { id: string }[]) {
  return PANEL_IDS.find((id) => !panes.some((pane) => pane.id === id));
}

/** Positions follow display order, independently of pane identity. */
export function panelSpacePanePositions(count: number) {
  if (count <= 1) return ['single'] as const;
  if (count === 2) return ['left', 'right'] as const;
  return ['left', 'right-top', 'right-bottom'] as const;
}

/** Keep the tab bar and a usable area below it, even in a small window. */
export function panelSpaceResizeRange(
  extent: number,
  side: PanelSpaceSplitSide,
) {
  const minSize = Math.min(side === 'left' ? 160 : 120, extent / 2);
  return { minSize, maxSize: extent - minSize };
}

function leadingSize(extent: number, side: PanelSpaceSplitSide, share = 0.5) {
  const { minSize, maxSize } = panelSpaceResizeRange(extent, side);
  return Math.min(maxSize, Math.max(minSize, extent * share));
}

/** The third pane divides the right column; the first keeps its full height. */
export function panelSpaceRects(
  width: number,
  height: number,
  count: number,
  gap: number,
  split?: PanelSpaceSplit,
): readonly PaneRect[] {
  const full = { left: 0, top: 0, width, height };
  if (count < 2) return [full];
  const columnGap = Math.min(width, gap);
  const columns = width - columnGap;
  const leftWidth = leadingSize(columns, 'left', split?.left);
  const left = { ...full, width: leftWidth };
  const right = {
    ...full,
    left: leftWidth + columnGap,
    width: columns - leftWidth,
  };
  if (count === 2) return [left, right];
  const rowGap = Math.min(height, gap);
  const rows = height - rowGap;
  const upperHeight = leadingSize(rows, 'top', split?.top);
  return [
    left,
    { ...right, height: upperHeight },
    { ...right, height: rows - upperHeight, top: upperHeight + rowGap },
  ];
}

export function panelSpaceContentRect(pane: PaneRect, inset: number): PaneRect {
  return {
    left: inset + pane.left,
    top: inset + pane.top + PANEL_SPACE_TAB_HEIGHT,
    width: pane.width,
    height: Math.max(0, pane.height - PANEL_SPACE_TAB_HEIGHT),
  };
}
