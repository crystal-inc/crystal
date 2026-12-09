/**
 * Pointer-position → drop-intent resolver for flat DOM lists.
 *
 * Hit-tests pointermove coordinates against rows tagged with a caller-chosen
 * `data-*` attribute and emits a `before`/`after` intent based on which half
 * of the target row the cursor is over. Used by `useListReorderDrag` to drive
 * drag-to-reorder interactions on top of the low-level `useDraggable` +
 * `DragProvider` primitives.
 */

export type ReorderDropIntent =
  | { type: 'before'; targetId: string }
  | { type: 'after'; targetId: string }
  | null;

export interface ListReorderControllerOptions {
  /** Data attribute used to tag a draggable row, e.g. `data-page-id`. */
  rowAttribute: string;
  onIntentChange(intent: ReorderDropIntent): void;
}

export class ListReorderController {
  private sourceId: string | null = null;
  private currentIntent: ReorderDropIntent = null;
  private readonly datasetKey: string;
  private readonly options: ListReorderControllerOptions;

  constructor(options: ListReorderControllerOptions) {
    this.options = options;
    this.datasetKey = options.rowAttribute
      .replace(/^data-/, '')
      .replace(/-(\w)/g, (_, c: string) => c.toUpperCase());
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

  end(): ReorderDropIntent {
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

  private _compute(clientX: number, clientY: number): ReorderDropIntent {
    if (!this.sourceId) return null;

    const el = document.elementFromPoint(clientX, clientY);
    const rowEl = el?.closest(
      `[${this.options.rowAttribute}]`,
    ) as HTMLElement | null;
    if (!rowEl) return null;

    const targetId = (rowEl.dataset as Record<string, string | undefined>)[
      this.datasetKey
    ];
    if (!targetId) return null;
    if (targetId === this.sourceId) return null;

    const rect = rowEl.getBoundingClientRect();
    const zone = (clientY - rect.top) / rect.height;

    return zone < 0.5
      ? { type: 'before', targetId }
      : { type: 'after', targetId };
  }

  private _intentEqual(a: ReorderDropIntent, b: ReorderDropIntent): boolean {
    if (a === b) return true;
    if (!a || !b) return false;
    return a.type === b.type && a.targetId === b.targetId;
  }
}
