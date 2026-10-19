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
  /** Keep a drag inside the tree whose canonical scene owns it. */
  rowRoot?(): Element | null;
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
    const rowEl = el?.closest(
      `[${this.options.rowAttribute}]`,
    ) as HTMLElement | null;
    if (!rowEl) return null;
    if (this.options.rowRoot && !this.options.rowRoot()?.contains(rowEl))
      return null;

    const targetId = (rowEl.dataset as Record<string, string | undefined>)[
      this.datasetKey
    ];
    if (!targetId) return null;
    if (targetId === this.sourceId) return null;
    if (this.descendantIds.has(targetId)) return null;

    const parentId = this.options.getNodeParentId(targetId) ?? null;
    const acceptsChildren = this.options.nodeAcceptsChildren(targetId);

    const rect = rowEl.getBoundingClientRect();
    const zone = (clientY - rect.top) / rect.height;

    let intent: DropIntent;
    if (acceptsChildren) {
      // `after` means "beside the target, under the target's parent", and its
      // indicator is drawn along the target row's BOTTOM edge. When the target
      // is expanded, the row under that edge is the target's own first child —
      // so the gap the user is pointing at is INSIDE the container, and an
      // `after` there would draw a line promising one placement and perform its
      // opposite. The whole lower part of an expanded row is therefore `into`.
      // Nothing becomes unreachable: the slot beside such a container is the
      // `before` half of the next row that is not its descendant.
      if (zone < 0.25) {
        intent = { type: 'before', targetId, newParentId: parentId };
      } else if (zone > 0.75 && !this._rowIsExpanded(rowEl)) {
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
      const newParentId =
        intent.type === 'into' ? intent.frameId : intent.newParentId;
      if (!this.options.canDrop(this.sourceId, newParentId)) return null;
    }
    return intent;
  }

  /**
   * Whether this row currently shows its children beneath it — asked of the
   * rendered tree rather than of the graph, because the question is about what
   * the user is pointing AT. `aria-expanded` is the tree's own answer: the
   * treeitem carries it for keyboard and screen-reader users already, it is set
   * only on rows that have children, and it follows the projection exactly,
   * including logical rows inside a component instance that the graph's own
   * child list never mentions. A list whose rows are not treeitems (pages,
   * Token Sets) has no such attribute and keeps the plain before/after zones.
   */
  private _rowIsExpanded(rowEl: HTMLElement): boolean {
    const item = rowEl.matches('[aria-expanded]')
      ? rowEl
      : rowEl.querySelector('[aria-expanded]');
    return item?.getAttribute('aria-expanded') === 'true';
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
