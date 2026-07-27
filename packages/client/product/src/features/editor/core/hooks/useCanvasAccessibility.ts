import { useCanvasAccessibilityStore } from '@/features/editor/core/accessibility/canvasAccessibilityStore';

/**
 * Reactive read and write of the persisted canvas accessibility preference.
 * React consumers use this domain hook; the store remains an implementation
 * detail except where non-React lifecycle code needs an imperative subscription.
 */
export function useCanvasAccessibility(): {
  enabled: boolean;
  setEnabled: (enabled: boolean) => void;
} {
  const enabled = useCanvasAccessibilityStore((state) => state.enabled);
  const setEnabled = useCanvasAccessibilityStore((state) => state.setEnabled);
  return { enabled, setEnabled };
}
