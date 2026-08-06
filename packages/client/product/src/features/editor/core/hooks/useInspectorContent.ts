import { useSelectedIds, useEditingPathId } from './useSelection';
import { useActiveTool } from './useTool';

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
 *   - 'frame-presets' — the frame tool is active (preset sizes)
 *   - 'selection'     — one or more nodes selected
 *   - 'default'       — nothing to inspect: the document view (page + preferences)
 *
 * Order matters. The frame tool outranks selection: picking the tool is an
 * explicit request for the size list, so it must not be shadowed by whatever
 * happened to be selected beforehand. Path editing outranks both — the vertex
 * editor is a mode the frame tool cannot be entered from.
 */
export type InspectorContent = 'path' | 'frame-presets' | 'selection' | 'default';

export function useInspectorContent(): InspectorContent {
  const selectedIds = useSelectedIds();
  const editingPathId = useEditingPathId();
  const { activeTool } = useActiveTool();

  if (editingPathId) return 'path';
  if (activeTool === 'frame') return 'frame-presets';
  if (selectedIds.size > 0) return 'selection';
  return 'default';
}
