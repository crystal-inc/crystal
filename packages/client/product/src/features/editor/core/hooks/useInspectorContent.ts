import { useSyncExternalStore } from 'react';
import {
  getActiveAuthoredEditProjection,
  subscribeActiveAuthoredEditProjection,
} from '@repo/renderer';
import { presenceProvider } from '@/features/editor/core/engine/presenceProvider';
import { useEditingPathId, useSceneSelection } from './useSelection';
import { useActiveTool } from './useTool';

const subscribeAuthoredEdit = (notify: () => void) =>
  subscribeActiveAuthoredEditProjection(presenceProvider, notify);
const getAuthoredEdit = () => getActiveAuthoredEditProjection(presenceProvider);
const getServerAuthoredEdit = () => null;

/**
 * What the right properties panel (the "inspector") should show — the SINGLE
 * source of truth for its content decision. `PrimaryPropertiesPanel` switches on
 * this to render, and `useInspectorVisible` derives the collapsed-chrome mount
 * flag from it. Add a branch HERE (plus its render arm in the panel) instead of
 * duplicating the condition across both.
 *
 * NOTE: "inspector" here means the WHOLE properties panel — not to be confused
 * with the `SelectionInspector` component, which is only the `'selection'` arm.
 *
 *   - 'path'          — a path is being edited (vertex editor)
 *   - 'frame-presets' — the frame tool is active AND on its Frame sub-tool
 *                       (preset sizes)
 *   - 'selection'     — one or more nodes selected
 *   - 'default'       — nothing to inspect: the document view (page + preferences)
 *
 * Order matters. The frame tool ordinarily outranks selection: picking the
 * tool is an explicit request for the size list, so it must not be shadowed by
 * whatever happened to be selected beforehand. Once drag creation authors and
 * selects a node, that active creation projection exposes the ordinary
 * selection inspector instead. Path editing outranks both — the vertex editor
 * is a mode the frame tool cannot be entered from.
 *
 * The sub-tool check is NOT redundant — do not simplify it away. Slice is a
 * sub-tool of the frame family (`setSubTool('frame', 'slice')`, shortcut `s`),
 * so it also sets `activeTool === 'frame'`; without the sub-tool test, reaching
 * for Slice would replace the selected node's properties with the frame preset
 * list. The predicate is deliberately the same expression `FrameTool` uses for
 * its active state, so the panel and the toolbar can never disagree about
 * whether the Frame tool is the one in hand.
 */
export type InspectorContent =
  | 'path'
  | 'frame-presets'
  | 'selection'
  | 'default';

export function useInspectorContent(): InspectorContent {
  const selection = useSceneSelection();
  const editingPathId = useEditingPathId();
  const { activeTool, activeSubTools } = useActiveTool();
  const authoredEdit = useSyncExternalStore(
    subscribeAuthoredEdit,
    getAuthoredEdit,
    getServerAuthoredEdit,
  );

  const frameToolActive =
    activeTool === 'frame' && (activeSubTools['frame'] ?? 'frame') === 'frame';

  if (editingPathId) return 'path';
  if (frameToolActive && authoredEdit?.kind !== 'creation')
    return 'frame-presets';
  if (selection.targets.size > 0) return 'selection';
  return 'default';
}
