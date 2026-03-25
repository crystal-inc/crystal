import type { SelectionRenderer } from '../renderers/SelectionRenderer';
import type { DirtyTracker } from '../systems/DirtyTracker';
import type { CursorManager } from '../systems/CursorManager';
import { useSceneStore } from '@/store/scene';
import { useSelectionStore } from '@/store/selection';
import { useViewportStore } from '@/store/viewport';
import { getWorldTransform } from '@/utils/worldTransform';
import { getParentWorldOffset } from '@/utils/bounds';
import {
  computeCombinedBounds,
  computeResize,
  computeResizeSingle,
  computeScale,
  computeScaleSingle,
  computeRotate,
  collectDescendantSnapshots,
  type HandlePosition,
  type TransformSnapshot,
} from '@/utils/transformMath';
import type { Point } from '@/types/geometry';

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

export class TransformHandler {
  private selectionRenderer: SelectionRenderer;
  private dirtyTracker: DirtyTracker;
  private cursorManager: CursorManager;
  private state: TransformState | null = null;
  private cursorSet = false;
  private lastWorldCursor: Point | null = null;
  private lastModifiers = { shift: false, alt: false, meta: false };
  private keyHandler = (e: KeyboardEvent) => this.onKeyChange(e);

  isActive = false;

  constructor(selectionRenderer: SelectionRenderer, dirtyTracker: DirtyTracker, cursorManager: CursorManager) {
    this.selectionRenderer = selectionRenderer;
    this.dirtyTracker = dirtyTracker;
    this.cursorManager = cursorManager;
  }

  shouldHandle(clientX: number, clientY: number, canvasRect: DOMRect): boolean {
    const selectedIds = useSelectionStore.getState().selectedIds;
    if (selectedIds.size === 0) return false;

    const screenX = clientX - canvasRect.left;
    const screenY = clientY - canvasRect.top;
    return this.selectionRenderer.hitTestHandles(screenX, screenY) !== null;
  }

  /** Update cursor based on what's under the pointer. Called from EventRouter on hover. */
  updateCursor(clientX: number, clientY: number, canvasRect: DOMRect): void {
    const selectedIds = useSelectionStore.getState().selectedIds;
    if (selectedIds.size === 0) {
      if (this.cursorSet) { this.cursorManager.resetTemporary(); this.cursorSet = false; }
      return;
    }

    const screenX = clientX - canvasRect.left;
    const screenY = clientY - canvasRect.top;
    const hit = this.selectionRenderer.hitTestHandles(screenX, screenY);

    if (hit?.type === 'handle') {
      this.cursorManager.setTemporary(HANDLE_CURSORS[hit.position]);
      this.cursorSet = true;
    } else if (hit?.type === 'rotate') {
      this.cursorManager.setTemporary('alias');
      this.cursorSet = true;
    } else if (this.cursorSet) {
      this.cursorManager.resetTemporary();
      this.cursorSet = false;
    }
  }

  onPointerDown(e: PointerEvent, canvasRect: DOMRect): void {
    const screenX = e.clientX - canvasRect.left;
    const screenY = e.clientY - canvasRect.top;
    const hit = this.selectionRenderer.hitTestHandles(screenX, screenY);
    if (!hit) return;

    const viewport = useViewportStore.getState();
    const worldCursor: Point = {
      x: (e.clientX - canvasRect.left - viewport.x) / viewport.scale,
      y: (e.clientY - canvasRect.top - viewport.y) / viewport.scale,
    };

    const selectedIds = useSelectionStore.getState().selectedIds;
    const sceneNodes = useSceneStore.getState().nodes;

    const startNodes = new Map<string, TransformSnapshot>();
    for (const id of selectedIds) {
      const node = sceneNodes.get(id);
      if (!node) continue;
      const world = getWorldTransform(sceneNodes, id);
      startNodes.set(id, {
        x: world.x,
        y: world.y,
        width: node.width,
        height: node.height,
        rotation: node.rotation,
      });
    }

    const startDescendants = collectDescendantSnapshots(selectedIds, sceneNodes);

    const startBounds = computeCombinedBounds(sceneNodes, selectedIds);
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
        worldCursor.y - startCenter.y,
        worldCursor.x - startCenter.x,
      );
    } else {
      mode = e.metaKey || e.ctrlKey ? 'scale' : 'resize';
      handle = hit.position;
    }

    this.state = {
      mode,
      handle,
      startWorldCursor: worldCursor,
      startNodes,
      startDescendants,
      startBounds,
      startCenter,
      startAngle,
    };
    this.lastWorldCursor = worldCursor;
    this.lastModifiers = { shift: e.shiftKey, alt: e.altKey, meta: e.metaKey };
    this.isActive = true;

    window.addEventListener('keydown', this.keyHandler);
    window.addEventListener('keyup', this.keyHandler);
  }

  onPointerMove(e: PointerEvent, canvasRect: DOMRect): void {
    if (!this.state) return;

    const viewport = useViewportStore.getState();
    const worldCursor: Point = {
      x: (e.clientX - canvasRect.left - viewport.x) / viewport.scale,
      y: (e.clientY - canvasRect.top - viewport.y) / viewport.scale,
    };

    this.lastWorldCursor = worldCursor;
    this.lastModifiers = { shift: e.shiftKey, alt: e.altKey, meta: e.metaKey };
    this.applyTransform(worldCursor, this.lastModifiers);
  }

  private onKeyChange(e: KeyboardEvent): void {
    if (!this.state || !this.lastWorldCursor) return;

    const modifiers = { shift: e.shiftKey, alt: e.altKey, meta: e.metaKey };
    if (
      modifiers.shift === this.lastModifiers.shift &&
      modifiers.alt === this.lastModifiers.alt &&
      modifiers.meta === this.lastModifiers.meta
    ) return;

    this.lastModifiers = modifiers;
    this.applyTransform(this.lastWorldCursor, modifiers);
  }

  private applyTransform(worldCursor: Point, modifiers: { shift: boolean; alt: boolean; meta: boolean }): void {
    if (!this.state) return;

    const { mode, handle, startWorldCursor, startNodes, startDescendants, startBounds, startCenter, startAngle } = this.state;

    const delta: Point = {
      x: worldCursor.x - startWorldCursor.x,
      y: worldCursor.y - startWorldCursor.y,
    };

    const isSingle = startNodes.size === 1;
    let updates: Map<string, Partial<TransformSnapshot>>;

    if (mode === 'resize' && handle) {
      if (isSingle) {
        const [nodeId, snap] = startNodes.entries().next().value as [string, TransformSnapshot];
        const partial = computeResizeSingle(snap, handle, delta, {
          shift: modifiers.shift,
          alt: modifiers.alt,
        });
        updates = new Map([[nodeId, partial]]);
      } else {
        updates = computeResize(startNodes, startBounds, handle, delta, {
          shift: modifiers.shift,
          alt: modifiers.alt,
        });
      }
    } else if (mode === 'scale' && handle) {
      if (isSingle) {
        const [nodeId, snap] = startNodes.entries().next().value as [string, TransformSnapshot];
        updates = computeScaleSingle(nodeId, snap, handle, delta, { alt: modifiers.alt }, startDescendants);
      } else {
        updates = computeScale(startNodes, startCenter, handle, delta, startBounds, startDescendants, { alt: modifiers.alt });
      }
    } else if (mode === 'rotate') {
      updates = computeRotate(startNodes, startCenter, startAngle, worldCursor, modifiers.shift);
    } else {
      return;
    }

    const store = useSceneStore.getState();
    for (const [id, partial] of updates) {
      const node = store.nodes.get(id);
      if (!node) continue;

      const isTopLevelSelected = startNodes.has(id);
      const localPartial: Record<string, number> = {};

      if (isTopLevelSelected) {
        const parentOffset = getParentWorldOffset(store.nodes, node.parentId);
        if (partial.x !== undefined) localPartial.x = partial.x - parentOffset.x;
        if (partial.y !== undefined) localPartial.y = partial.y - parentOffset.y;
      } else {
        if (partial.x !== undefined) localPartial.x = partial.x;
        if (partial.y !== undefined) localPartial.y = partial.y;
      }
      if (partial.width !== undefined) localPartial.width = partial.width;
      if (partial.height !== undefined) localPartial.height = partial.height;
      if (partial.rotation !== undefined) localPartial.rotation = partial.rotation;

      store.updateNode(id, localPartial);
    }
  }

  onPointerUp(): void {
    this.state = null;
    this.lastWorldCursor = null;
    this.isActive = false;
    this.dirtyTracker.dirtySelection = true;
    this.cursorManager.resetTemporary();
    this.cursorSet = false;

    window.removeEventListener('keydown', this.keyHandler);
    window.removeEventListener('keyup', this.keyHandler);
  }

  destroy(): void {
    this.state = null;
    this.isActive = false;
    window.removeEventListener('keydown', this.keyHandler);
    window.removeEventListener('keyup', this.keyHandler);
  }
}
