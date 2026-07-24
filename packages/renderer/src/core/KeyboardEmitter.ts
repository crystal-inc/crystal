type KeyboardCallback = (e: KeyboardEvent) => void;

/**
 * Centralised keyboard event hub — one `window` listener per event type,
 * handlers subscribe/unsubscribe freely without touching the DOM.
 */
export class KeyboardEmitter {
  private keydownListeners = new Set<KeyboardCallback>();
  private keyupListeners = new Set<KeyboardCallback>();
  private readonly canEmit: () => boolean;

  constructor(canEmit: () => boolean = () => true) {
    this.canEmit = canEmit;
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (!this.canEmit()) return;
    for (const cb of this.keydownListeners) cb(e);
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    if (!this.canEmit()) return;
    for (const cb of this.keyupListeners) cb(e);
  };

  start(): void {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
  }

  onKeydown(cb: KeyboardCallback): () => void {
    this.keydownListeners.add(cb);
    return () => this.keydownListeners.delete(cb);
  }

  onKeyup(cb: KeyboardCallback): () => void {
    this.keyupListeners.add(cb);
    return () => this.keyupListeners.delete(cb);
  }

  destroy(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    this.keydownListeners.clear();
    this.keyupListeners.clear();
  }
}
