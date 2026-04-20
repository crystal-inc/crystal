export type SetDropIntent =
  | { type: 'before'; targetId: string }
  | { type: 'after'; targetId: string }
  | null;

export interface SetDragControllerOptions {
  onIntentChange(intent: SetDropIntent): void;
}

/**
 * Pointer-position → drop-intent resolver for the sets sidebar.
 *
 * Matches the pattern used by `PageDragController`: during a drag, `move()`
 * is called on every pointermove; it hit-tests against DOM rows tagged with
 * `data-set-id` and emits a `before`/`after` intent based on which half of
 * the target row the cursor is over.
 */
export class SetDragController {
  private sourceId: string | null = null;
  private currentIntent: SetDropIntent = null;

  private readonly options: SetDragControllerOptions;

  constructor(options: SetDragControllerOptions) {
    this.options = options;
  }

  start(sourceId: string): void {
    this.sourceId = sourceId;
    this.currentIntent = null;
    this.options.onIntentChange(null);
  }

  move(clientX: number, clientY: number): void {
    const next = this._compute(clientX, clientY);
    if (!this._intentEqual(next, this.currentIntent)) {
      this.currentIntent = next;
      this.options.onIntentChange(next);
    }
  }

  end(): SetDropIntent {
    const intent = this.currentIntent;
    this.sourceId = null;
    this.currentIntent = null;
    this.options.onIntentChange(null);
    return intent;
  }

  cancel(): void {
    if (this.sourceId !== null) {
      this.options.onIntentChange(null);
    }
    this.sourceId = null;
    this.currentIntent = null;
  }

  private _compute(clientX: number, clientY: number): SetDropIntent {
    if (!this.sourceId) return null;

    const el = document.elementFromPoint(clientX, clientY);
    const rowEl = el?.closest('[data-set-id]') as HTMLElement | null;
    if (!rowEl) return null;

    const targetId = rowEl.dataset.setId;
    if (!targetId) return null;
    if (targetId === this.sourceId) return null;

    const rect = rowEl.getBoundingClientRect();
    const zone = (clientY - rect.top) / rect.height;

    return zone < 0.5
      ? { type: 'before', targetId }
      : { type: 'after', targetId };
  }

  private _intentEqual(a: SetDropIntent, b: SetDropIntent): boolean {
    if (a === b) return true;
    if (!a || !b) return false;
    return a.type === b.type && a.targetId === b.targetId;
  }
}
