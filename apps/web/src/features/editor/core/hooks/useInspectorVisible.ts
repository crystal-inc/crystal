import { useSelectedIds, useEditingPathId } from './useSelection';
import { useActiveTool } from './useTool';

/**
 * Whether the right properties panel has anything to show. Drives whether the
 * panel mounts at all: by default (nothing selected, default tool) the right
 * side stays empty. True when an element is selected, a path is being edited,
 * or the frame tool is active (which shows frame presets).
 */
export function useInspectorVisible(): boolean {
  const selectedIds = useSelectedIds();
  const editingPathId = useEditingPathId();
  const { activeTool } = useActiveTool();

  return selectedIds.size > 0 || !!editingPathId || activeTool === 'frame';
}
