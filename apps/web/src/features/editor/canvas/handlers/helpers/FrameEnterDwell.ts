import { useSceneStore } from '@/store/scene';
import { getWorldTransform, getParentWorldOffset } from '@repo/engine/geometry';
import type { Bounds } from '@repo/engine/geometry';

interface DragContext {
  nodeId: string;
  excludeIds: Set<string>;
}

/**
 * Manages the dwell timer and frame entry logic for canvas drag.
 *
 * Entering a frame is deferred: the node must hover still over a frame for
 * FRAME_ENTER_DELAY ms before being absorbed. Quick pass-throughs are ignored.
 * Releasing the mouse (flush) commits any pending entry immediately.
 * Leaving a frame is always immediate — call cancel() for that.
 */
export class FrameEnterDwell {
  private frameId: string | null = null;
  private context: DragContext | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  private readonly delay: number;
  private readonly findDropTarget: (draggedBounds: Bounds, excludeIds: Set<string>) => string | null;

  constructor(
    delay: number,
    /** Should return the frame id if draggedBounds overlaps it enough, otherwise null. */
    findDropTarget: (draggedBounds: Bounds, excludeIds: Set<string>) => string | null,
  ) {
    this.delay = delay;
    this.findDropTarget = findDropTarget;
  }

  /** Start (or restart) the dwell timer for the given frame. */
  schedule(frameId: string, context: DragContext): void {
    this.cancel();
    this.frameId = frameId;
    this.context = context;
    this.timer = setTimeout(() => {
      const id = this.frameId!;
      const ctx = this.context!;
      this.frameId = null;
      this.context = null;
      this.timer = null;
      this.enterFrame(id, ctx);
    }, this.delay);
  }

  /** Cancel a pending entry without committing (e.g. cursor left the frame). */
  cancel(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.frameId = null;
    this.context = null;
  }

  /** Commit immediately — used on pointer up so releasing the mouse still enters the frame. */
  flush(): void {
    const id = this.frameId;
    const ctx = this.context;
    this.cancel();
    if (id && ctx) this.enterFrame(id, ctx);
  }

  get pending(): string | null {
    return this.frameId;
  }

  private enterFrame(frameId: string, { nodeId, excludeIds }: DragContext): void {
    const store = useSceneStore.getState();
    const graph = store.graph;
    const node = graph.getNode(nodeId);
    if (!node) return;

    // Re-verify overlap in case state changed between scheduling and committing.
    const worldPos = getWorldTransform(graph, nodeId);
    const t = node.components.transform;
    const draggedBounds: Bounds = { x: worldPos.x, y: worldPos.y, width: t.width, height: t.height };
    if (this.findDropTarget(draggedBounds, excludeIds) !== frameId) return;

    const parentOffset = getParentWorldOffset(graph, frameId);
    store.updateComponent(nodeId, 'transform', { x: worldPos.x - parentOffset.x, y: worldPos.y - parentOffset.y });
    store.moveNode(nodeId, frameId);
  }
}
