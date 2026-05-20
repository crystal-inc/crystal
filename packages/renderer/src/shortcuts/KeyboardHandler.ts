/**
 * Handles global keyboard shortcuts while the canvas is active.
 *
 * Thin dispatcher: iterates over KEYBOARD_SHORTCUTS and delegates to action
 * functions when a matching key + modifier combination is detected.
 */
import type { EngineContext } from '../core/EnginePlugin';
import type { InteractionMode } from '../types';
import { BaseInputHandler } from '../interactions/InteractionLayer';
import { KEYBOARD_SHORTCUTS } from './shortcuts';
import { matchesModifiers, matchShortcutKey } from './matching';
import { getEditingConfig } from '@repo/engine/nodes';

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
      // Form elements outside the canvas (property panel, modals, etc.) must
      // not lose keystrokes to canvas shortcuts.
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      // Canvas-side text editing: read through the engine's typeConfig
      // accessor so the "is this node text-editable?" rule lives in one place.
      const editingState = context.state.getEditingState();
      if (editingState.nodeId) {
        const node = context.state.getGraph().getNode(editingState.nodeId);
        if (node && getEditingConfig(node).textEditable) return;
      }

      for (const shortcut of KEYBOARD_SHORTCUTS) {
        const keys = Array.isArray(shortcut.key) ? shortcut.key : [shortcut.key];
        const matchedKey = matchShortcutKey(e, keys);
        if (matchedKey !== null && matchesModifiers(e, shortcut.modifiers)) {
          // Default: preventDefault unless explicitly set to false
          if (shortcut.preventDefault !== false) {
            e.preventDefault();
          }
          shortcut.action(context, matchedKey);
          return;
        }
      }
    });
  }

  destroy(): void {
    this.unsubscribe?.();
  }
}
