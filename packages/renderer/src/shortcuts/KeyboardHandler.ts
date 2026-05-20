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
      if (editingState.nodeId) return;

      for (const shortcut of KEYBOARD_SHORTCUTS) {
        const keys = Array.isArray(shortcut.key) ? shortcut.key : [shortcut.key];
        const matchedKey = matchShortcutKey(e, keys);
        if (matchedKey !== null && matchesModifiers(e, shortcut.modifiers)) {
          // Default: preventDefault unless explicitly set to false. When
          // `false`, the action receives the event and can call
          // `e.preventDefault()` itself based on what it actually did.
          if (shortcut.preventDefault !== false) {
            e.preventDefault();
          }
          shortcut.action(context, matchedKey, e);
          return;
        }
      }
    });
  }

  destroy(): void {
    this.unsubscribe?.();
  }
}
