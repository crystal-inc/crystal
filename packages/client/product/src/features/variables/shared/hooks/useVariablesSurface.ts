import { useCallback, useState } from 'react';
import { editorStorage, EDITOR_STORAGE_KEYS } from '@/features/editor/core/storage/editorStorage';

/** Where the variables UI is shown: inline in the side panel's Variables view,
 *  or in the pop-out manager window. */
export type VariablesSurface = 'panel' | 'manager';

/**
 * Remembers the last-used variables surface — the side-panel Variables view
 * (`'panel'`) or the pop-out manager window (`'manager'`) — persisted through
 * the editor storage seam so the choice survives a reload. Re-entering the
 * Variables view restores whichever surface was last open.
 */
export function useVariablesSurface() {
  const [surface, setSurfaceState] = useState<VariablesSurface>(() => {
    const stored = editorStorage.get<VariablesSurface>(
      EDITOR_STORAGE_KEYS.variablesSurface,
      'panel',
    );
    return stored === 'manager' ? 'manager' : 'panel';
  });

  const setSurface = useCallback((next: VariablesSurface) => {
    setSurfaceState(next);
    editorStorage.set(EDITOR_STORAGE_KEYS.variablesSurface, next);
  }, []);

  return { surface, setSurface };
}
