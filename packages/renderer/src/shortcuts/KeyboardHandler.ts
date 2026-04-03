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
import { matchesModifiers } from './matching';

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

      const pressedKey = e.key.toLowerCase();
      // On macOS, Alt changes e.key to special characters (e.g. ⌥+K → 'ż').
      // Fall back to e.code (physical key) for reliable matching.
      const codeKey = e.code.replace(/^Key/, '').replace(/^Digit/, '').toLowerCase();

      for (const shortcut of KEYBOARD_SHORTCUTS) {
        const keys = Array.isArray(shortcut.key) ? shortcut.key : [shortcut.key];
        if ((keys.includes(pressedKey) || keys.includes(codeKey)) && matchesModifiers(e, shortcut.modifiers)) {
          // Default: preventDefault unless explicitly set to false
          if (shortcut.preventDefault !== false) {
            e.preventDefault();
          }
          shortcut.action(context, pressedKey);
          return;
        }
      }
    });
  }

  destroy(): void {
    this.unsubscribe?.();
  }
}
