import { resolveSelectionEditDecision } from '../selection/projectSceneSelection';
/**
 * Handles global keyboard shortcuts while the canvas is active.
 *
 * Thin dispatcher: iterates over KEYBOARD_SHORTCUTS and delegates to action
 * functions when a matching key + modifier combination is detected.
 */
import type { SharedEngineContext } from '../core/EnginePlugin';
import type { InteractionMode } from '../types';
import { BaseInputHandler } from '../interactions/InteractionLayer';
import { KEYBOARD_SHORTCUTS } from './shortcuts';
import { matchesModifiers, matchShortcutKey } from './matching';
import { isTextEditingActive } from '@repo/engine/scene';

export class KeyboardHandler extends BaseInputHandler {
  readonly name = 'keyboard';
  readonly priority = 0;

  private unsubscribe?: () => void;

  isActiveInMode(_mode: InteractionMode): boolean {
    return true;
  }
  canHandle(_event: PointerEvent, _canvas: HTMLCanvasElement): boolean {
    return false;
  }
  onPointerDown(_event: PointerEvent, _canvas: HTMLCanvasElement): void {}
  onPointerMove(_event: PointerEvent, _canvas: HTMLCanvasElement): void {}
  onPointerUp(_event: PointerEvent, _canvas: HTMLCanvasElement): void {}

  init(context: SharedEngineContext): void {
    super.init(context);

    this.unsubscribe = context.keyboard.onKeydown((e: KeyboardEvent) => {
      // Form elements outside the canvas (property panel, modals, etc.) must
      // not lose keystrokes to canvas shortcuts.
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      // Canvas-side text editing: defer the keystroke to PM (Enter splits
      // paragraphs, Backspace deletes chars, Mod+C/V handle text clipboard,
      // …). Same predicate is used by web's useToolShortcuts.
      const { nodeId } = context.state.getEditingState();
      if (isTextEditingActive(nodeId, context.state.getGraph())) return;

      for (const shortcut of KEYBOARD_SHORTCUTS) {
        const keys = Array.isArray(shortcut.key)
          ? shortcut.key
          : [shortcut.key];
        const matchedKey = matchShortcutKey(e, keys);
        if (matchedKey !== null && matchesModifiers(e, shortcut.modifiers)) {
          if (shortcut.yieldsToFocusedControl && yieldsToFocusedControl(e)) {
            return;
          }
          if (shortcut.preventDefault !== false) {
            e.preventDefault();
          }
          const state = context.state.captureOperationState
            ? context.state.captureOperationState()
            : context.state;
          if (!state) return;
          const actionContext = { ...context, state };
          const run = () => {
            if (
              !resolveSelectionEditDecision(
                state.getSelection(),
                {
                  pageId: state.getActivePageId(),
                  graph: state.getGraph(),
                  components: state.getComponentIndex(),
                },
                !state.isEditable(),
              ).enabled
            )
              return;
            return shortcut.action(actionContext, matchedKey);
          };
          // A release can still be committing its history item when this key
          // arrives. Capture the current tasks before tracking this shortcut,
          // so the shortcut never waits on itself.
          const result = shortcut.immediate
            ? run()
            : (() => {
                const generation = context.interactionTasks.capture();
                return context.interactionTasks.awaitCurrentTasks().then(() => {
                  if (!context.interactionTasks.isCurrent(generation)) return;
                  return run();
                });
              })();
          if (result) {
            void context.interactionTasks
              .track(result)
              .catch((error: unknown) => {
                console.error('[renderer] shortcut action failed', error);
              });
          }
          return;
        }
      }
    });
  }

  destroy(): void {
    this.unsubscribe?.();
  }
}

function yieldsToFocusedControl(e: KeyboardEvent): boolean {
  if (e.defaultPrevented) return true;
  const target = e.target as HTMLElement | null;
  return target?.isContentEditable === true;
}
