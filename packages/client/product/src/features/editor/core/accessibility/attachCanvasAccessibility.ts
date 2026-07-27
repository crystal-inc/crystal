import { useCanvasAccessibilityStore } from './canvasAccessibilityStore';
import {
  CanvasAccessibilityController,
  type AccessibilityStateProvider,
} from './CanvasAccessibilityController';

export function attachCanvasAccessibility(
  container: HTMLElement,
  provider: AccessibilityStateProvider,
): () => void {
  let controller: CanvasAccessibilityController | null = null;
  let detached = false;

  const reconcileEnabled = (enabled: boolean): void => {
    controller?.destroy();
    controller = null;
    if (enabled) {
      controller = new CanvasAccessibilityController(container, provider);
      controller.start();
    }
  };

  reconcileEnabled(useCanvasAccessibilityStore.getState().enabled);
  const unsubscribe = useCanvasAccessibilityStore.subscribe((state, previous) => {
    if (state.enabled !== previous.enabled) reconcileEnabled(state.enabled);
  });

  return () => {
    if (detached) return;
    detached = true;
    unsubscribe();
    controller?.destroy();
    controller = null;
  };
}
