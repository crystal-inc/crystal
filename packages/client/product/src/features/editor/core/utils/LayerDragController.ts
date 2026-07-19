export type DropIntent =
  | { type: 'before'; targetId: string; newParentId: string | null }
  | { type: 'after'; targetId: string; newParentId: string | null }
  | { type: 'into'; frameId: string }
  | null;

export interface LayerDragControllerOptions {
  /**
   * Returns whether `id` can be a drop target for "into" (i.e. it accepts
   * children). Driven by `getParentingConfig(node).acceptsChildren` in the
   * caller so the check stays in the engine's type-config, not here.
   */
  nodeAcceptsChildren(id: string): boolean;
  getNodeParentId(id: string): string | null | undefined;
  getDescendantIds(id: string): string[];
  /**
   * Returns whether `sourceId` may be re-parented to `newParentId` (null = root).
   * Hook this up to the engine's `canAcceptChild` so layer-panel drops respect
   * the same guard rules as canvas drops — e.g. slice nodes refuse any parent.
   * If undefined, all drops are allowed (back-compat).
   */
  canDrop?(sourceId: string, newParentId: string | null): boolean;
  /** e.g. 'data-layer-id' */
  rowAttribute: string;
  onIntentChange(intent: DropIntent): void;
}

export class LayerDragController {
  private sourceId: string | null = null;
  private descendantIds: Set<string> = new Set();
  private currentIntent: DropIntent = null;
  // Precomputed dataset key from rowAttribute (e.g. 'data-layer-id' → 'layerId')
  private readonly datasetKey: string;

  private readonly options: LayerDragControllerOptions;
  constructor(options: LayerDragControllerOptions) {
    this.options = options;
    this.datasetKey = options.rowAttribute
      .replace(/^data-/, '')
      .replace(/-(\w)/g, (_, c: string) => (c as string).toUpperCase());
  }

  start(sourceId: string): void {
    this.sourceId = sourceId;
    this.descendantIds = new Set(this.options.getDescendantIds(sourceId));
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

  /** Returns the final committed intent and resets state. Safe to call once. */
  end(): DropIntent {
    const intent = this.currentIntent;
    this.sourceId = null;
    this.descendantIds = new Set();
    this.currentIntent = null;
    this.options.onIntentChange(null);
    return intent;
  }

  /** Resets without committing. No-op if already reset. */
  cancel(): void {
    if (this.sourceId !== null) {
      this.options.onIntentChange(null);
    }
    this.sourceId = null;
    this.descendantIds = new Set();
    this.currentIntent = null;
  }

  private _compute(clientX: number, clientY: number): DropIntent {
    if (!this.sourceId) return null;

    const el = document.elementFromPoint(clientX, clientY);
    const rowEl = el?.closest(`[${this.options.rowAttribute}]`) as HTMLElement | null;
    if (!rowEl) return null;

    const targetId = (rowEl.dataset as Record<string, string | undefined>)[this.datasetKey];
    if (!targetId) return null;
    if (targetId === this.sourceId) return null;
    if (this.descendantIds.has(targetId)) return null;

    const parentId = this.options.getNodeParentId(targetId) ?? null;
    const acceptsChildren = this.options.nodeAcceptsChildren(targetId);

    const rect = rowEl.getBoundingClientRect();
    const zone = (clientY - rect.top) / rect.height;

    let intent: DropIntent;
    if (acceptsChildren) {
      if (zone < 0.25) {
        intent = { type: 'before', targetId, newParentId: parentId };
      } else if (zone > 0.75) {
        intent = { type: 'after', targetId, newParentId: parentId };
      } else {
        intent = { type: 'into', frameId: targetId };
      }
    } else {
      if (zone < 0.5) {
        intent = { type: 'before', targetId, newParentId: parentId };
      } else {
        intent = { type: 'after', targetId, newParentId: parentId };
      }
    }

    // Reject intents that would reparent in a way the engine's guard rules
    // forbid — same `canAcceptChild` check the canvas drag path uses, so layer-
    // panel and canvas behave consistently (e.g. slice nodes refuse any parent).
    if (this.options.canDrop) {
      const newParentId = intent.type === 'into' ? intent.frameId : intent.newParentId;
      if (!this.options.canDrop(this.sourceId, newParentId)) return null;
    }
    return intent;
  }

  private _intentEqual(a: DropIntent, b: DropIntent): boolean {
    if (a === b) return true;
    if (!a || !b) return false;
    if (a.type !== b.type) return false;
    if (a.type === 'into' && b.type === 'into') return a.frameId === b.frameId;
    if (
      (a.type === 'before' || a.type === 'after') &&
      (b.type === 'before' || b.type === 'after')
    ) {
      return a.targetId === b.targetId && a.newParentId === b.newParentId;
    }
    return false;
  }
}
