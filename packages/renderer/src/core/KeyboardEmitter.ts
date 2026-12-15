import { isInputOwnedEvent } from '@repo/shared';

type KeyboardCallback = (e: KeyboardEvent) => void;

/**
 * Centralised keyboard event hub: one `window` listener per event type,
 * handlers subscribe/unsubscribe freely without touching the DOM.
 *
 * `onKeydown` listens in the bubble phase, beside the editor's own shortcuts.
 * `claimKeydown` is for an interaction in progress (a path being drawn) that
 * owns a key for as long as it runs: it hears the key in the capture phase,
 * before any shortcut, and a key it `preventDefault`s is input-owned to every
 * shortcut after it (`isInputOwnedEvent`), so Cmd+Z undoes the pen's last point
 * rather than the document's last action.
 */
export class KeyboardEmitter {
  private keydownListeners = new Set<KeyboardCallback>();
  private keydownClaims = new Set<KeyboardCallback>();
  private keyupListeners = new Set<KeyboardCallback>();
  private readonly heldKeys = new Set<string>();
  private readonly canEmit: () => boolean;

  constructor(canEmit: () => boolean = () => true) {
    this.canEmit = canEmit;
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (!this.canEmit() || isInputOwnedEvent(e)) return;
    this.heldKeys.add(e.code || e.key);
    for (const cb of this.keydownListeners) cb(e);
  };

  private onKeyDownCapture = (e: KeyboardEvent): void => {
    if (!this.canEmit() || isInputOwnedEvent(e)) return;
    for (const cb of this.keydownClaims) cb(e);
  };

  // Command admission can close during reset or view handoff; releases of
  // already accepted keys still belong to this owner, including inside inputs.
  private onKeyUp = (e: KeyboardEvent): void => {
    const wasHeld = this.heldKeys.delete(e.code || e.key);
    if (!wasHeld && !this.canEmit()) return;
    for (const cb of this.keyupListeners) cb(e);
  };

  start(): void {
    window.addEventListener('keydown', this.onKeyDownCapture, true);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
  }

  onKeydown(cb: KeyboardCallback): () => void {
    this.keydownListeners.add(cb);
    return () => this.keydownListeners.delete(cb);
  }

  /** Hear keydown before every shortcut while an interaction owns its keys. */
  claimKeydown(cb: KeyboardCallback): () => void {
    this.keydownClaims.add(cb);
    return () => this.keydownClaims.delete(cb);
  }

  onKeyup(cb: KeyboardCallback): () => void {
    this.keyupListeners.add(cb);
    return () => this.keyupListeners.delete(cb);
  }

  destroy(): void {
    window.removeEventListener('keydown', this.onKeyDownCapture, true);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    this.keydownListeners.clear();
    this.keydownClaims.clear();
    this.keyupListeners.clear();
    this.heldKeys.clear();
  }
}
