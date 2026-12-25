import { useIsAuthoredCreationActive } from './useAuthoredEditProjection';
import { useStore } from 'zustand';
import { useCanvasPorts } from './useCanvasState';
import { useSharedInspectorSession } from './useSharedInspectorSession';
import { useActiveTool } from './useTool';
import { usePrototypeMode } from './usePrototypeMode';

/**
 * What the right properties panel (the "inspector") should show: the SINGLE
 * source of truth for its content decision. `PrimaryPropertiesPanel` switches on
 * this to render, and `useInspectorVisible` derives the collapsed-chrome mount
 * flag from it. Add a branch HERE (plus its render arm in the panel) instead of
 * duplicating the condition across both.
 *
 * NOTE: "inspector" here means the WHOLE properties panel, not to be confused
 * with the `SelectionInspector` component, which is only the `'selection'` arm.
 *
 *   - 'path': a path is being edited (selection properties plus
 *                       vertex controls)
 *   - 'drawing': the Pen or Pencil stroke, including a live draft
 *   - 'frame-presets': the frame tool is active AND on its Frame sub-tool
 *                       (preset sizes)
 *   - 'selection': one or more nodes selected (settled, not a pending
 *                       pointer selection)
 *   - 'prototype-page': nothing selected in Prototype mode: the page's flows,
 *                       so the mode (and its tab) stays on screen
 *   - 'default' (nothing to inspect): show the canvas view options
 *
 * Order matters. The frame tool ordinarily outranks selection: picking the
 * tool is an explicit request for the size list, so it must not be shadowed by
 * whatever happened to be selected beforehand. Once drag creation authors and
 * selects a node, that active creation projection exposes the ordinary
 * selection inspector instead. Path editing outranks both: the vertex editor
 * is a mode the frame tool cannot be entered from.
 *
 * The sub-tool check is NOT redundant: do not simplify it away. Slice is a
 * sub-tool of the frame family (`setSubTool('frame', 'slice')`, shortcut `s`),
 * so it also sets `activeTool === 'frame'`; without the sub-tool test, reaching
 * for Slice would replace the selected node's properties with the frame preset
 * list. The predicate is deliberately the same expression `FrameTool` uses for
 * its active state, so the panel and the toolbar can never disagree about
 * whether the Frame tool is the one in hand.
 */
export type InspectorContent =
  | 'path'
  | 'drawing'
  | 'frame-presets'
  | 'selection'
  | 'prototype-page'
  | 'default';

export function useInspectorContent(): InspectorContent {
  const canvas = useSharedInspectorSession();
  const ports = useCanvasPorts();
  // The presented selection, like the panel's own content: a press or a
  // marquee in flight keeps the previous view instead of opening it empty.
  const selection = useStore(
    canvas?.binding.state.selection ?? ports.selection,
    (state) => state.settledSelection,
  );
  const editingPathId = useStore(
    canvas?.binding.state.selection ?? ports.selection,
    (state) => state.editingPathId,
  );
  const { activeTool, activeSubTools } = useActiveTool();
  const authoredCreationActive = useIsAuthoredCreationActive(canvas?.presence);
  const prototypeMode = usePrototypeMode().active;

  const frameToolActive =
    activeTool === 'frame' && (activeSubTools['frame'] ?? 'frame') === 'frame';

  if (editingPathId) return 'path';
  if (activeTool === 'pen') return 'drawing';
  if (frameToolActive && !authoredCreationActive) return 'frame-presets';
  if (selection.targets.size > 0) return 'selection';
  if (prototypeMode) return 'prototype-page';
  return 'default';
}
