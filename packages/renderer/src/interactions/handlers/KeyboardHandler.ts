/**
 * Handles global keyboard shortcuts while the canvas is active.
 *
 * Currently handles:
 * - Delete / Backspace — removes all selected nodes and clears their locks.
 *
 * Input fields (input, textarea, select) are ignored so typing doesn't
 * accidentally delete nodes.
 */
import type { EngineContext } from '../../core/EnginePlugin';
import type { InteractionMode } from '../../types';
import { BaseInputHandler } from '../InteractionLayer';

export class KeyboardHandler extends BaseInputHandler {
  readonly name = 'keyboard';
  readonly priority = 0;

  private unsubscribe?: () => void;

  isActiveInMode(_mode: InteractionMode): boolean { return true; }
  canHandle(_event: PointerEvent, _canvas: HTMLCanvasElement): boolean { return false; }
  onPointerDown(_event: PointerEvent, _canvas: HTMLCanvasElement): void {}
  onPointerMove(_event: PointerEvent, _canvas: HTMLCanvasElement): void {}
  onPointerUp(_event: PointerEvent, _canvas: HTMLCanvasElement): void {}

  init(context: EngineContext): void {
    super.init(context);

    this.unsubscribe = context.keyboard.onKeydown((e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      const editingState = context.state.getEditingState();

      // While editing, suppress all global keyboard shortcuts
      if (editingState.nodeId) return;

      // Enter key on selected text node: enter editing
      if (e.key === 'Enter') {
        const { selectedIds } = context.state.getSelection();
        if (selectedIds.size === 1) {
          const nodeId = selectedIds.values().next().value as string;
          const node = context.state.getGraph().getNode(nodeId);
          if (node?.type === 'text' && context.textEditing) {
            context.textEditing.enterEditing(nodeId);
            return;
          }
        }
      }

      if (e.key === 'Delete' || e.key === 'Backspace') {
        const { selectedIds } = context.state.getSelection();
        if (selectedIds.size > 0) {
          for (const id of selectedIds) {
            const graph = context.state.getGraph();
            const descendants = graph.getDescendants(id);
            for (const desc of descendants) {
              context.state.clearLock(desc.id);
            }
            context.state.clearLock(id);
            context.state.removeNode(id);
          }
          context.state.clearSelection();
        }
      }
    });
  }

  destroy(): void {
    this.unsubscribe?.();
  }
}
