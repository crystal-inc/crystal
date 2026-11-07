import { createContext, use } from 'react';
import type { LayerOrderDirection } from '@/features/editor/core/operations/reorderLayers';
import type { BaseNode } from '@repo/engine/nodes';

interface State {
  ids: readonly string[];
  nodes: readonly BaseNode[];
}

export interface CanvasContextMenuActions {
  reorderLayers: (direction: LayerOrderDirection) => void;
  wrapInContainer: () => void;
  wrapInGroup: () => void;
  convertToSection: () => void;
  convertToFrame: () => void;
  ungroup: () => void;
  addAutoLayout: () => void;
  removeAutoLayout: () => void;
  selectAllWithSameFill: () => void;
  selectAllWithSameStroke: () => void;
  selectAllWithSameType: () => void;
  export: () => void;
  openInBrowser: () => void;
  openInFocus: () => void;
}

interface Meta {
  canReorderLayers: boolean;
  canWrap: boolean;
  /** True under the same predicate as `canWrap` (no `rootOnly` node in the
   *  selection). Gates "Wrap in group". */
  canGroup: boolean;
  canConvertToSection: boolean;
  canConvertToFrame: boolean;
  canUngroup: boolean;
  autoLayoutAction: 'add' | 'remove' | null;
  /** True when there's exactly one node selected AND it carries a non-empty
   *  fills collection. Gates "Select all with same fill". */
  canSelectSameFill: boolean;
  /** True when there's exactly one node selected AND it carries a non-empty
   *  strokes collection. Gates "Select all with same stroke". */
  canSelectSameStroke: boolean;
  /** True when there's exactly one node selected. Gates "Select all with
   *  same type". */
  canSelectSameType: boolean;
  /** True when the selection is non-empty. Gates "Export…" (any node is
   *  exportable — SVG always, PNG/JPG via render-core). */
  canExport: boolean;
  canOpenInBrowser: boolean;
  /** True when the selection resolves to one top-level frame. Gates "Focus". */
  canFocus: boolean;
  /** True when at least one of the action items is eligible. Read by
   *  `Trigger` (capture-phase gate) and `Content` (conditional render). */
  hasAnyAction: boolean;
}

export interface CanvasContextMenuValue {
  state: State;
  actions: CanvasContextMenuActions;
  meta: Meta;
}

// Keep this identity independent of the component that Fast Refresh replaces.
export const CanvasContextMenuContext =
  createContext<CanvasContextMenuValue | null>(null);

export function useCanvasContextMenu(): CanvasContextMenuValue {
  const ctx = use(CanvasContextMenuContext);
  if (!ctx) {
    throw new Error(
      'useCanvasContextMenu must be used inside <CanvasContextMenu.Root>',
    );
  }
  return ctx;
}
