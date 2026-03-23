export interface DragManagerOptions {
  /** Minimum pointer movement in px before drag activates. Default: 4 */
  activationDistance?: number;
  /**
   * Called once when drag activates. Returns all item ids that should be
   * visually grouped with the source (e.g. frame + all its descendants).
   * sourceId is always included by DragManager even if omitted from the return value.
   * Default: returns [sourceId].
   *
   * Intentionally a one-shot callback rather than per-item to avoid the symmetric
   * grouping problem: dragging a child should NOT pull the parent into the group.
   */
  getDragGroup?: (sourceId: string) => string[];
  onDragStart?: (event: DragStartEvent) => void;
  /**
   * Available for consumers that construct DragManager directly.
   * Not forwarded through DragProvider — consumers that need raw pointermove
   * (e.g. LayerDragController) register window listeners directly.
   */
  onDragMove?: (event: DragMoveEvent) => void;
  onDragEnd?: (event: DragEndEvent) => void;
}

export interface DragStartEvent {
  sourceId: string;
  /** sourceId plus all ids returned by getDragGroup. sourceId always included. */
  groupIds: string[];
  initialX: number;
  initialY: number;
}

export interface DragMoveEvent {
  sourceId: string;
  clientX: number;
  clientY: number;
}

export interface DragEndEvent {
  sourceId: string;
  groupIds: string[];
  canceled: boolean;
}

export interface DragState {
  draggingId: string | null;
  /** All ids in the active drag group (sourceId + group members) */
  draggingGroupIds: Set<string>;
}
