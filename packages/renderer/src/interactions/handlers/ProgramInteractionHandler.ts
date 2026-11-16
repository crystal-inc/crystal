import type { SharedEngineContext } from '../../core/EnginePlugin';
import type { InputGesture } from '../../render-core/latency';
import { BaseInputHandler } from '../InteractionLayer';
import { isInputOwnedEvent } from '@repo/shared';

interface CursorManager {
  setTemporary(cursor: string): void;
  resetTemporary(): void;
}

/** The key held to hand the pointer to the canvas's programs. */
export const PROGRAM_INTERACTION_KEY = 'q';

/**
 * While {@link PROGRAM_INTERACTION_KEY} is held, the pointer belongs to the
 * programs on the canvas, not to the editor: a press, a drag and a hover
 * select, move and outline nothing. Programs still read the pointer and the
 * press — that tracking sits beside the interaction layer and never passes
 * through it — so holding the key is how a reader plays with a live program
 * without the editor answering the same clicks.
 *
 * A press started while the key is held stays this handler's until it is
 * released, whatever the key does meanwhile; one started without it belongs to
 * the editor as usual.
 */
export class ProgramInteractionHandler extends BaseInputHandler {
  readonly name = 'program-interaction';
  /** Ahead of navigation and every tool: the held key decides first. */
  readonly priority = 110;

  private held = false;
  private pressing = false;
  private unsubKeyDown?: () => void;
  private unsubKeyUp?: () => void;
  private readonly handleBlur = () => this.release();

  private cursor(): CursorManager | undefined {
    return this.context.getPlugin<CursorManager>('cursorManager');
  }

  init(context: SharedEngineContext): void {
    super.init(context);
    this.unsubKeyDown = context.keyboard.onKeydown((e) => {
      if (!isProgramInteractionKey(e) || isInputOwnedEvent(e)) return;
      // A repeat still claims the key, so no tool shortcut answers it.
      e.preventDefault();
      if (e.repeat || this.held) return;
      this.held = true;
      this.cursor()?.setTemporary('default');
      if (context.state.getSelection().hoveredTarget !== null) {
        context.state.setHovered(null);
      }
    });
    this.unsubKeyUp = context.keyboard.onKeyup((e) => {
      if (e.key.toLowerCase() === PROGRAM_INTERACTION_KEY) this.release();
    });
    // A window that loses focus never sees the key go up.
    window.addEventListener('blur', this.handleBlur);
  }

  /** Whether the key is held now (the editor gets no hover meanwhile). */
  holdsPointer(): boolean {
    return this.held || this.pressing;
  }

  latencyGesture(): InputGesture | null {
    return null;
  }

  canHandle(e: PointerEvent): boolean {
    return this.held && e.button === 0;
  }

  onPointerDown(): void {
    this.pressing = true;
  }

  onPointerMove(): void {}

  onPointerUp(): void {
    this.pressing = false;
    if (!this.held) this.cursor()?.resetTemporary();
  }

  isInteractionActive(): boolean {
    return this.pressing;
  }

  private release(): void {
    if (!this.held) return;
    this.held = false;
    if (!this.pressing) this.cursor()?.resetTemporary();
  }

  destroy(): void {
    this.unsubKeyDown?.();
    this.unsubKeyUp?.();
    window.removeEventListener('blur', this.handleBlur);
  }
}

/** The bare key, no modifier: a chord belongs to whatever it names. */
function isProgramInteractionKey(e: KeyboardEvent): boolean {
  return (
    !e.isComposing &&
    !e.metaKey &&
    !e.ctrlKey &&
    !e.altKey &&
    !e.shiftKey &&
    e.key.toLowerCase() === PROGRAM_INTERACTION_KEY
  );
}
