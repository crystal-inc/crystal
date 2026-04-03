import {
  getWorldTransform,
  getParentWorldOffset,
  computeCombinedBounds,
  computeResize,
  computeResizeSingle,
  computeScale,
  computeScaleSingle,
  computeRotate,
  collectDescendantSnapshots,
} from '@repo/engine/geometry';
import type { Point, HandlePosition, TransformSnapshot } from '@repo/engine/geometry';
import type { EngineContext } from '../../core/EnginePlugin';
import type { CanvasInteraction } from '../CanvasInteraction';
import type { SelectionHit } from '../../rendering/SelectionRenderer';

type TransformMode = 'resize' | 'scale' | 'rotate';

interface TransformState {
  mode: TransformMode;
  handle: HandlePosition | null;
  startWorldCursor: Point;
  startNodes: Map<string, TransformSnapshot>;
  startDescendants: Map<string, TransformSnapshot>;
  startBounds: { x: number; y: number; width: number; height: number };
  startCenter: Point;
  startAngle: number;
}

const HANDLE_CURSORS: Record<HandlePosition, string> = {
  nw: 'nwse-resize',
  n: 'ns-resize',
  ne: 'nesw-resize',
  e: 'ew-resize',
  se: 'nwse-resize',
  s: 'ns-resize',
  sw: 'nesw-resize',
  w: 'ew-resize',
};

/** Returns the first entry. Caller must ensure map is non-empty. */
function firstEntry<K, V>(map: Map<K, V>): [K, V] {
  const entry = map.entries().next();
  if (entry.done) throw new Error('firstEntry called on empty map');
  return entry.value;
}

export class TransformInteraction implements CanvasInteraction {
  private state: TransformState | null = null;
  private cursorSet = false;
  private lastWorldPoint: Point = { x: 0, y: 0 };
  private unsubKeyDown?: () => void;
  private unsubKeyUp?: () => void;
  isActive = false;

  private readonly onKeyChange = (e: KeyboardEvent) => {
    if (e.key !== 'Shift' && e.key !== 'Alt') return;
    this.applyTransform(e);
  };

  private readonly context: EngineContext;
  constructor(context: EngineContext) { this.context = context; }

  private getSelectionRenderer() {
    return this.context.getPlugin<{ hitTestHandles(x: number, y: number): SelectionHit }>('selection');
  }

  private getCursorManager() {
    return this.context.getPlugin<{ setTemporary(cursor: string): void; resetTemporary(): void }>('cursorManager');
  }

  onPointerDown(e: PointerEvent, worldPoint: Point, canvasRect: DOMRect): boolean {
    const { selectedIds } = this.context.state.getSelection();
    if (selectedIds.size === 0) return false;

    const screenX = e.clientX - canvasRect.left;
    const screenY = e.clientY - canvasRect.top;
    const selectionRenderer = this.getSelectionRenderer();
    if (!selectionRenderer) return false;
    const hit = selectionRenderer.hitTestHandles(screenX, screenY);
    if (!hit) return false;

    const graph = this.context.state.getGraph();

    const startNodes = new Map<string, TransformSnapshot>();
    for (const id of selectedIds) {
      const node = graph.getNode(id);
      if (!node) continue;
      const world = getWorldTransform(graph, id);
      startNodes.set(id, {
        x: world.x,
        y: world.y,
        width: node.components.transform.width,
        height: node.components.transform.height,
        rotation: world.rotation,
      });
    }

    const startDescendants = collectDescendantSnapshots(graph, selectedIds);
    const startBounds = computeCombinedBounds(graph, selectedIds);
    const startCenter: Point = {
      x: startBounds.x + startBounds.width / 2,
      y: startBounds.y + startBounds.height / 2,
    };

    let mode: TransformMode;
    let handle: HandlePosition | null = null;
    let startAngle = 0;

    if (hit.type === 'rotate') {
      mode = 'rotate';
      startAngle = Math.atan2(
        worldPoint.y - startCenter.y,
        worldPoint.x - startCenter.x,
      );
    } else {
      mode = e.metaKey || e.ctrlKey ? 'scale' : 'resize';
      handle = hit.position;
    }

    this.state = {
      mode,
      handle,
      startWorldCursor: worldPoint,
      startNodes,
      startDescendants,
      startBounds,
      startCenter,
      startAngle,
    };
    this.lastWorldPoint = worldPoint;
    this.isActive = true;
    this.unsubKeyDown = this.context.keyboard.onKeydown(this.onKeyChange);
    this.unsubKeyUp = this.context.keyboard.onKeyup(this.onKeyChange);
    return true;
  }

  onPointerMove(e: PointerEvent, worldPoint: Point, _canvasRect: DOMRect): void {
    if (!this.state) return;
    this.lastWorldPoint = worldPoint;
    this.applyTransform(e);
  }

  private applyTransform(e: { shiftKey: boolean; altKey: boolean }): void {
    if (!this.state) return;

    const { mode, handle, startWorldCursor, startNodes, startDescendants, startBounds, startCenter, startAngle } = this.state;
    const worldPoint = this.lastWorldPoint;
    const shift = e.shiftKey;
    const alt = e.altKey;

    const delta: Point = {
      x: worldPoint.x - startWorldCursor.x,
      y: worldPoint.y - startWorldCursor.y,
    };

    let updates: Map<string, Partial<TransformSnapshot>>;

    if ((mode === 'resize' || mode === 'scale') && handle) {
      const isSingle = startNodes.size === 1;
      const [firstId, firstSnap] = isSingle ? firstEntry(startNodes) : [null, null];

      if (mode === 'resize') {
        updates = isSingle
          ? new Map([[firstId!, computeResizeSingle(firstSnap!, handle, delta, { shift, alt })]])
          : computeResize(startNodes, startBounds, handle, delta, { shift, alt });
      } else {
        updates = isSingle
          ? computeScaleSingle(firstId!, firstSnap!, handle, delta, { shift, alt }, startDescendants)
          : computeScale(startNodes, startCenter, handle, delta, startBounds, startDescendants, { shift, alt });
      }
    } else if (mode === 'rotate') {
      updates = computeRotate(startNodes, startCenter, startAngle, worldPoint, shift);
    } else {
      return;
    }

    const state = this.context.state;
    const graph = state.getGraph();
    for (const [id, partial] of updates) {
      const node = graph.getNode(id);
      if (!node) continue;

      const offset = startNodes.has(id)
        ? getParentWorldOffset(graph, node.parentId)
        : { x: 0, y: 0 };

      state.updateComponent(id, 'transform', {
        ...(partial.x !== undefined && { x: partial.x - offset.x }),
        ...(partial.y !== undefined && { y: partial.y - offset.y }),
        ...(partial.width !== undefined && { width: partial.width }),
        ...(partial.height !== undefined && { height: partial.height }),
        ...(partial.rotation !== undefined && { rotation: partial.rotation }),
      });
    }
  }

  onPointerUp(): void {
    if (this.state) {
      this.applyTextAutoResizeTransition();
    }
    this.removeKeyListeners();
    this.state = null;
    this.isActive = false;
    this.getCursorManager()?.resetTemporary();
    this.cursorSet = false;
  }

  private applyTextAutoResizeTransition(): void {
    if (!this.state || this.state.mode === 'rotate') return;
    const { handle, startNodes } = this.state;
    if (!handle || startNodes.size !== 1) return;

    const [nodeId] = firstEntry(startNodes);
    const node = this.context.state.getGraph().getNode(nodeId);
    if (!node || node.type !== 'text' || !node.components.text) return;

    const autoResize = node.components.text.autoResize;
    const isSide = handle === 'e' || handle === 'w';

    let newMode: 'width' | 'height' | 'fixed' | null = null;

    if (autoResize === 'width' && isSide) {
      newMode = 'height';
    } else if (autoResize === 'height' && !isSide) {
      newMode = 'fixed';
    }

    if (newMode) {
      this.context.state.updateComponent(nodeId, 'text', { autoResize: newMode });
      // Trigger dimension recalculation for auto modes
      if (newMode !== 'fixed') {
        this.context.textEditing?.resizeToFit(nodeId);
      }
    }
  }

  onHover(e: PointerEvent, canvasRect: DOMRect): void {
    const { selectedIds } = this.context.state.getSelection();
    const cursorManager = this.getCursorManager();
    if (selectedIds.size === 0) {
      if (this.cursorSet) { cursorManager?.resetTemporary(); this.cursorSet = false; }
      return;
    }

    const selectionRenderer = this.getSelectionRenderer();
    if (!selectionRenderer) return;

    const screenX = e.clientX - canvasRect.left;
    const screenY = e.clientY - canvasRect.top;
    const hit = selectionRenderer.hitTestHandles(screenX, screenY);

    if (hit?.type === 'handle') {
      cursorManager?.setTemporary(HANDLE_CURSORS[hit.position]);
      this.cursorSet = true;
    } else if (hit?.type === 'rotate') {
      cursorManager?.setTemporary('alias');
      this.cursorSet = true;
    } else if (this.cursorSet) {
      cursorManager?.resetTemporary();
      this.cursorSet = false;
    }
  }

  destroy(): void {
    this.removeKeyListeners();
    this.state = null;
    this.isActive = false;
  }

  private removeKeyListeners(): void {
    this.unsubKeyDown?.();
    this.unsubKeyUp?.();
    this.unsubKeyDown = undefined;
    this.unsubKeyUp = undefined;
  }
}
