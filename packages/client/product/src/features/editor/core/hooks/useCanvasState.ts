import { useStore } from 'zustand';
import { useOptionalCanvasSession } from '../workspace/CanvasSessionContext';
import { mainCanvasViewState } from '../engine/canvasStateBinding';
import type { SceneState } from '../stores/scene';
import type { useSelectionStore } from '../stores/selection';
import type { useActivePageStore } from '../stores/activePage';
import type { useEditingStore } from '../stores/editing';

/** Session ports behind the domain hook boundary; legacy standalone surfaces retain Main. */
export function useCanvasPorts() {
  return useOptionalCanvasSession()?.binding.state ?? mainCanvasViewState;
}
export function useCanvasSceneStore<T>(selector: (state: SceneState) => T): T {
  return useStore(useCanvasPorts().scene, selector);
}
export function useCanvasSelectionStore<T>(
  selector: (state: ReturnType<typeof useSelectionStore.getState>) => T,
): T {
  return useStore(useCanvasPorts().selection, selector);
}
export function useCanvasPageStore<T>(
  selector: (state: ReturnType<typeof useActivePageStore.getState>) => T,
): T {
  return useStore(useCanvasPorts().page, selector);
}
export function useCanvasEditingStore<T>(
  selector: (state: ReturnType<typeof useEditingStore.getState>) => T,
): T {
  return useStore(useCanvasPorts().editing, selector);
}
