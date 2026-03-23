/**
 * Handles global keyboard shortcuts while the canvas is active.
 *
 * Not a CanvasInteraction — keyboard events are independent of the pointer
 * gesture lifecycle, so this class manages its own event listener.
 *
 * Currently handles:
 * - Delete / Backspace — removes all selected nodes and clears their escape locks.
 *
 * Input fields (input, textarea, select) are ignored so typing doesn't
 * accidentally delete nodes.
 */
import { useSceneStore } from '@/store/scene';
import { useSelectionStore } from '@/store/selection';
import { clearEscapeLockForNode } from '@/features/editor/locks';

/**
 * Handles global keyboard shortcuts on the canvas.
 * Not a CanvasInteraction (pointer-unrelated) — managed separately by the router.
 */
export class KeyboardInteraction {
  private readonly handleKeyDown: (e: KeyboardEvent) => void;

  constructor() {
    this.handleKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.key === 'Delete' || e.key === 'Backspace') {
        const selectedIds = useSelectionStore.getState().selectedIds;
        if (selectedIds.size > 0) {
          for (const id of selectedIds) {
            useSceneStore.getState().removeNode(id);
            clearEscapeLockForNode(id);
          }
          useSelectionStore.getState().clearSelection();
        }
      }
    };

    window.addEventListener('keydown', this.handleKeyDown);
  }

  destroy(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
  }
}
