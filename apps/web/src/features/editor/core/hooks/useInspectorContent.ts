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
 *   - 'selection'     — one or more nodes selected
 *   - 'frame-presets' — nothing selected + frame tool active (preset sizes)
 *   - 'default'       — nothing to inspect: the document view (page + preferences)
 */
export type InspectorContent = 'path' | 'selection' | 'frame-presets' | 'default';

export function useInspectorContent(): InspectorContent {
  const selectedIds = useSelectedIds();
  const editingPathId = useEditingPathId();
  const { activeTool } = useActiveTool();

  if (editingPathId) return 'path';
  if (selectedIds.size > 0) return 'selection';
  if (activeTool === 'frame') return 'frame-presets';
  return 'default';
}
