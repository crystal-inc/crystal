export type PageDropIntent =
  | { type: 'before'; targetId: string }
  | { type: 'after'; targetId: string }
  | null;

export interface PageDragControllerOptions {
  rowAttribute: string;
  onIntentChange(intent: PageDropIntent): void;
}

export class PageDragController {
  private sourceId: string | null = null;
  private currentIntent: PageDropIntent = null;
  private readonly datasetKey: string;

  private readonly options: PageDragControllerOptions;

  constructor(options: PageDragControllerOptions) {
    this.options = options;
    this.datasetKey = options.rowAttribute
      .replace(/^data-/, '')
      .replace(/-(\w)/g, (_, c: string) => (c as string).toUpperCase());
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

  end(): PageDropIntent {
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

  private _compute(clientX: number, clientY: number): PageDropIntent {
    if (!this.sourceId) return null;

    const el = document.elementFromPoint(clientX, clientY);
    const rowEl = el?.closest(`[${this.options.rowAttribute}]`) as HTMLElement | null;
    if (!rowEl) return null;

    const targetId = (rowEl.dataset as Record<string, string | undefined>)[this.datasetKey];
    if (!targetId) return null;
    if (targetId === this.sourceId) return null;

    const rect = rowEl.getBoundingClientRect();
    const zone = (clientY - rect.top) / rect.height;

    return zone < 0.5
      ? { type: 'before', targetId }
      : { type: 'after', targetId };
  }

  private _intentEqual(a: PageDropIntent, b: PageDropIntent): boolean {
    if (a === b) return true;
    if (!a || !b) return false;
    return a.type === b.type && a.targetId === b.targetId;
  }
}
