import {
  useCanvasPreferencesStore,
  type CanvasBackgroundPattern,
  type CanvasBackgroundPreferences,
} from '@/features/editor/core/stores/canvasPreferences';

export type { CanvasBackgroundPattern, CanvasBackgroundPreferences };

/**
 * Reactive read + write of the per-user canvas preferences.
 * Components consume this instead of importing the store directly (house rule).
 * One selector per field (values + the stable setters) so a change to one
 * preference re-renders without also subscribing the whole store.
 */
export function useCanvasPreferences(): {
  background: CanvasBackgroundPreferences;
  setBackground: (background: Partial<CanvasBackgroundPreferences>) => void;
  programAnimation: boolean;
  setProgramAnimation: (enabled: boolean) => void;
} {
  const background = useCanvasPreferencesStore((state) => state.background);
  const setBackground = useCanvasPreferencesStore(
    (state) => state.setBackground,
  );
  const programAnimation = useCanvasPreferencesStore(
    (state) => state.programAnimation,
  );
  const setProgramAnimation = useCanvasPreferencesStore(
    (state) => state.setProgramAnimation,
  );
  return {
    background,
    setBackground,
    programAnimation,
    setProgramAnimation,
  };
}
