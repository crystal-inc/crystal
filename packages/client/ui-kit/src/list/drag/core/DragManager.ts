import type {
  DragManagerOptions,
  DragStartEvent,
  DragMoveEvent,
  DragEndEvent,
} from './types';

export class DragManager {
  private items = new Map<string, HTMLElement>();
  private cleanupListeners: Array<() => void> = [];
  private canceledClick?: AbortController;

  private activeId: string | null = null;
  private activeGroupIds: Set<string> = new Set();
  private startX = 0;
  private startY = 0;
  private activated = false;

  private options: DragManagerOptions;
  constructor(options: DragManagerOptions) {
    this.options = options;
  }

  updateOptions(options: DragManagerOptions): void {
    this.options = options;
  }

  register(id: string, element: HTMLElement): () => void {
    this.items.set(id, element);

    const onPointerDown = (e: PointerEvent) => this._onPointerDown(e, id);
    element.addEventListener('pointerdown', onPointerDown);

    return () => {
      element.removeEventListener('pointerdown', onPointerDown);
      this.items.delete(id);
    };
  }

  destroy(): void {
    this.canceledClick?.abort();
    if (this.activated) {
      this._onPointerUp(null, true);
    } else {
      this._cleanupWindowListeners();
    }
    this.items.clear();
  }

  private _onPointerDown(e: PointerEvent, id: string): void {
    // Only primary button (left click / touch)
    if (e.button !== 0) return;

    this.activeId = id;
    this.startX = e.clientX;
    this.startY = e.clientY;
    this.activated = false;

    const onMove = (e: PointerEvent) => this._onPointerMove(e);
    const onUp = (e: PointerEvent) => this._onPointerUp(e, false);
    const onCancel = () => this._onPointerUp(null, true);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      if (this.activated) this._ignoreCanceledClick();
      this._onPointerUp(null, true);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('keydown', onKeyDown, true);

    this.cleanupListeners = [
      () => window.removeEventListener('pointermove', onMove),
      () => window.removeEventListener('pointerup', onUp),
      () => window.removeEventListener('pointercancel', onCancel),
      () => window.removeEventListener('keydown', onKeyDown, true),
    ];
  }

  private _onPointerMove(e: PointerEvent): void {
    if (!this.activeId) return;

    if (!this.activated) {
      const dist = Math.hypot(e.clientX - this.startX, e.clientY - this.startY);
      if (dist < (this.options.activationDistance ?? 4)) return;

      this.activated = true;
      this.activeGroupIds = this._resolveGroup(this.activeId);

      const event: DragStartEvent = {
        sourceId: this.activeId,
        groupIds: [...this.activeGroupIds],
        initialX: this.startX,
        initialY: this.startY,
      };
      this.options.onDragStart?.(event);
    }

    const event: DragMoveEvent = {
      sourceId: this.activeId,
      clientX: e.clientX,
      clientY: e.clientY,
    };
    this.options.onDragMove?.(event);
  }

  private _onPointerUp(_e: PointerEvent | null, canceled: boolean): void {
    this._cleanupWindowListeners();

    try {
      if (this.activated && this.activeId) {
        const event: DragEndEvent = {
          sourceId: this.activeId,
          groupIds: [...this.activeGroupIds],
          canceled,
        };
        this.options.onDragEnd?.(event);
      }
    } finally {
      this.activeId = null;
      this.activeGroupIds = new Set();
      this.activated = false;
    }
  }

  private _resolveGroup(sourceId: string): Set<string> {
    const extra = this.options.getDragGroup?.(sourceId) ?? [];
    return new Set([sourceId, ...extra]);
  }

  private _ignoreCanceledClick(): void {
    this.canceledClick?.abort();
    const guard = new AbortController();
    this.canceledClick = guard;
    const options = { capture: true, signal: guard.signal };
    const clear = () => guard.abort();
    // The button can stay down long after Escape. A fresh press starts a new
    // gesture, but the release click from the canceled gesture must be ignored.
    window.addEventListener('pointerdown', clear, options);
    window.addEventListener('pointercancel', clear, options);
    window.addEventListener(
      'click',
      (event) => {
        if (event.detail === 0) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        clear();
      },
      options,
    );
  }

  private _cleanupWindowListeners(): void {
    for (const fn of this.cleanupListeners) fn();
    this.cleanupListeners = [];
  }
}
