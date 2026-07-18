import {
  useCanvasPreferencesStore,
  type CanvasBackgroundPattern,
  type CanvasBackgroundPreferences,
} from '@/features/editor/core/stores/canvasPreferences';

export type { CanvasBackgroundPattern, CanvasBackgroundPreferences };

/**
 * Reactive read + write of the per-user canvas background preferences.
 * Components consume this instead of importing the store directly (house rule).
 * Keeps the two granular selectors (`background` + the stable `setBackground`)
 * so a background change re-renders without also subscribing the whole store.
 */
export function useCanvasPreferences(): {
  background: CanvasBackgroundPreferences;
  setBackground: (background: Partial<CanvasBackgroundPreferences>) => void;
} {
  const background = useCanvasPreferencesStore((state) => state.background);
  const setBackground = useCanvasPreferencesStore((state) => state.setBackground);
  return { background, setBackground };
}
