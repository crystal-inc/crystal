import { screenDistanceToWorld, type Point } from '@repo/engine/geometry';
import type { PathVertex } from '@repo/engine/nodes';
import type { SharedEngineContext } from '../../core/EnginePlugin';
import type { CanvasInteraction } from '../CanvasInteraction';
import { isKey } from '../../shortcuts/matching';

const HIT_RADIUS_PX = 8;
const DOUBLE_CLICK_THRESHOLD = 300;
const DEFAULT_HANDLE_LENGTH = 30;

interface SelectedElement {
  type: 'vertex' | 'handleIn' | 'handleOut';
  subPathIndex: number;
  vertexIndex: number;
}

export class PathEditInteraction implements CanvasInteraction {
  private context: SharedEngineContext;
  private selected: SelectedElement | null = null;
  private dragStart: Point | null = null;
  private originalVertex: PathVertex | null = null;

  // Multi-select support
  private selectedVertices: Set<string> = new Set();
  private originalVertices: Map<string, PathVertex> = new Map();

  // Double-click tracking
  private lastClickTime = 0;
  private lastClickVertexKey: string | null = null;

  private unsubKeyboard?: () => void;

  constructor(context: SharedEngineContext) {
    this.context = context;
    this.unsubKeyboard = context.keyboard.onKeydown((e: KeyboardEvent) => {
      if (this.selectedVertices.size === 0) return;
      if (isKey(e, ['delete', 'backspace'])) {
        e.preventDefault();
        this.deleteSelectedVertices();
      }
    });
  }

  private vertexKey(si: number, vi: number): string {
    return `${si}-${vi}`;
  }

  private deleteSelectedVertices(): void {
    if (this.selectedVertices.size === 0) return;

    const pathId = this.context.state.getEditingPathId();
    if (!pathId) return;

    const node = this.context.state.getScene().nodes.get(pathId);
    if (!node || !node.components.path) return;

    const pathComp = node.components.path;
    const subPaths = pathComp.subPaths.map((sp) => ({
      ...sp,
      vertices: sp.vertices.map((v) => cloneVertex(v)),
    }));

    // Collect indices to remove per subpath, sorted descending for safe splice
    const toRemove = new Map<number, number[]>();
    for (const key of this.selectedVertices) {
      const [siStr, viStr] = key.split('-');
      const si = Number(siStr);
      const vi = Number(viStr);
      if (!toRemove.has(si)) toRemove.set(si, []);
      toRemove.get(si)!.push(vi);
    }

    for (const [si, indices] of toRemove) {
      const subPath = subPaths[si];
      if (!subPath) continue;
      // Sort descending so indices remain valid during removal
      indices.sort((a, b) => b - a);
      for (const vi of indices) {
        subPath.vertices.splice(vi, 1);
      }
    }

    // Remove empty subpaths
    const filtered = subPaths.filter((sp) => sp.vertices.length > 0);

    if (filtered.length === 0) {
      // All vertices deleted — exit edit mode
      this.context.state.setEditingPathId(null);
      return;
    }

    this.context.state.updateComponent(pathId, 'path', { subPaths: filtered });
    this.selectedVertices.clear();
    this.selected = null;
  }

  private toggleVertexType(si: number, vi: number): void {
    const pathId = this.context.state.getEditingPathId();
    if (!pathId) return;

    const node = this.context.state.getScene().nodes.get(pathId);
    if (!node || !node.components.path) return;

    const pathComp = node.components.path;
    const subPaths = pathComp.subPaths.map((sp) => ({
      ...sp,
      vertices: sp.vertices.map((v) => cloneVertex(v)),
    }));

    const v = subPaths[si]?.vertices[vi];
    if (!v) return;

    if (v.vertexType === 'straight' || (!v.handleIn && !v.handleOut)) {
      // Straight -> mirrored with default handles
      v.vertexType = 'mirrored';
      v.handleIn = { x: -DEFAULT_HANDLE_LENGTH, y: 0 };
      v.handleOut = { x: DEFAULT_HANDLE_LENGTH, y: 0 };
    } else {
      // Has handles -> straight
      v.vertexType = 'straight';
      v.handleIn = null;
      v.handleOut = null;
    }

    this.context.state.updateComponent(pathId, 'path', { subPaths });
  }

  onPointerDown(event: PointerEvent, worldPoint: Point, _canvasRect: DOMRect): boolean {
    const pathId = this.context.state.getEditingPathId();
    if (!pathId) return false;

    const node = this.context.state.getScene().nodes.get(pathId);
    if (!node || !node.components.path) return false;

    const pathComp = node.components.path;
    const t = node.components.transform;

    // Hit-test vertices and handles (in world space, zoom-adjusted)
    const viewport = this.context.state.getViewport();
    const hitRadius = screenDistanceToWorld(HIT_RADIUS_PX, viewport);
    for (let si = 0; si < pathComp.subPaths.length; si++) {
      const subPath = pathComp.subPaths[si]!;
      for (let vi = 0; vi < subPath.vertices.length; vi++) {
        const v = subPath.vertices[vi]!;
        const vWorld = { x: v.x + t.x, y: v.y + t.y };

        // Check handleIn
        if (v.handleIn) {
          const hx = vWorld.x + v.handleIn.x;
          const hy = vWorld.y + v.handleIn.y;
          if (distance(worldPoint, { x: hx, y: hy }) < hitRadius) {
            this.selected = { type: 'handleIn', subPathIndex: si, vertexIndex: vi };
            this.dragStart = worldPoint;
            this.originalVertex = cloneVertex(v);
            return true;
          }
        }

        // Check handleOut
        if (v.handleOut) {
          const hx = vWorld.x + v.handleOut.x;
          const hy = vWorld.y + v.handleOut.y;
          if (distance(worldPoint, { x: hx, y: hy }) < hitRadius) {
            this.selected = { type: 'handleOut', subPathIndex: si, vertexIndex: vi };
            this.dragStart = worldPoint;
            this.originalVertex = cloneVertex(v);
            return true;
          }
        }

        // Check vertex
        if (distance(worldPoint, vWorld) < hitRadius) {
          const key = this.vertexKey(si, vi);
          const now = Date.now();

          // Double-click detection
          if (this.lastClickVertexKey === key && now - this.lastClickTime < DOUBLE_CLICK_THRESHOLD) {
            this.toggleVertexType(si, vi);
            this.lastClickTime = 0;
            this.lastClickVertexKey = null;
            return true;
          }
          this.lastClickTime = now;
          this.lastClickVertexKey = key;

          // Shift multi-select
          if (event.shiftKey) {
            if (this.selectedVertices.has(key)) {
              this.selectedVertices.delete(key);
            } else {
              this.selectedVertices.add(key);
            }
          } else {
            if (!this.selectedVertices.has(key)) {
              this.selectedVertices.clear();
              this.selectedVertices.add(key);
            }
          }

          this.selected = { type: 'vertex', subPathIndex: si, vertexIndex: vi };
          this.dragStart = worldPoint;
          this.originalVertex = cloneVertex(v);

          // Store originals for all selected vertices
          this.originalVertices.clear();
          for (const selKey of this.selectedVertices) {
            const [selSi, selVi] = selKey.split('-').map(Number);
            const selSubPath = pathComp.subPaths[selSi!];
            if (selSubPath) {
              const selV = selSubPath.vertices[selVi!];
              if (selV) {
                this.originalVertices.set(selKey, cloneVertex(selV));
              }
            }
          }

          return true;
        }
      }
    }

    // Click on nothing — exit edit mode
    this.context.state.setEditingPathId(null);
    return false;
  }

  onPointerMove(_event: PointerEvent, worldPoint: Point, _canvasRect: DOMRect): void {
    if (!this.selected || !this.dragStart || !this.originalVertex) return;

    const pathId = this.context.state.getEditingPathId();
    if (!pathId) return;

    const node = this.context.state.getScene().nodes.get(pathId);
    if (!node || !node.components.path) return;

    const dx = worldPoint.x - this.dragStart.x;
    const dy = worldPoint.y - this.dragStart.y;

    // Deep clone subPaths for immutable update
    const pathComp = node.components.path;
    const subPaths = pathComp.subPaths.map((sp) => ({
      ...sp,
      vertices: sp.vertices.map((v) => cloneVertex(v)),
    }));

    if (this.selected.type === 'vertex') {
      // Move all selected vertices
      for (const key of this.selectedVertices) {
        const [si, vi] = key.split('-').map(Number);
        const orig = this.originalVertices.get(key);
        const v = subPaths[si!]?.vertices[vi!];
        if (v && orig) {
          v.x = orig.x + dx;
          v.y = orig.y + dy;
        }
      }
    } else {
      const v = subPaths[this.selected.subPathIndex]!.vertices[this.selected.vertexIndex]!;

      if (this.selected.type === 'handleOut') {
        const newHandleOut = {
          x: this.originalVertex.handleOut!.x + dx,
          y: this.originalVertex.handleOut!.y + dy,
        };
        v.handleOut = newHandleOut;
        if (v.vertexType === 'mirrored') {
          v.handleIn = { x: -newHandleOut.x, y: -newHandleOut.y };
        } else if (v.vertexType === 'asymmetric' && v.handleIn) {
          const inLen = Math.sqrt(v.handleIn.x ** 2 + v.handleIn.y ** 2);
          const outLen = Math.sqrt(newHandleOut.x ** 2 + newHandleOut.y ** 2);
          if (outLen > 0 && inLen > 0) {
            v.handleIn = {
              x: (-newHandleOut.x / outLen) * inLen,
              y: (-newHandleOut.y / outLen) * inLen,
            };
          }
        }
      } else if (this.selected.type === 'handleIn') {
        const newHandleIn = {
          x: this.originalVertex.handleIn!.x + dx,
          y: this.originalVertex.handleIn!.y + dy,
        };
        v.handleIn = newHandleIn;
        if (v.vertexType === 'mirrored') {
          v.handleOut = { x: -newHandleIn.x, y: -newHandleIn.y };
        } else if (v.vertexType === 'asymmetric' && v.handleOut) {
          const outLen = Math.sqrt(v.handleOut.x ** 2 + v.handleOut.y ** 2);
          const inLen = Math.sqrt(newHandleIn.x ** 2 + newHandleIn.y ** 2);
          if (inLen > 0 && outLen > 0) {
            v.handleOut = {
              x: (-newHandleIn.x / inLen) * outLen,
              y: (-newHandleIn.y / inLen) * outLen,
            };
          }
        }
      }
    }

    this.context.state.updateComponent(pathId, 'path', { subPaths });
  }

  onPointerUp(_event: PointerEvent): void {
    this.selected = null;
    this.dragStart = null;
    this.originalVertex = null;
    this.originalVertices.clear();
  }

  destroy(): void {
    this.selected = null;
    this.selectedVertices.clear();
    this.originalVertices.clear();
    this.unsubKeyboard?.();
  }
}

function cloneVertex(v: PathVertex): PathVertex {
  return {
    x: v.x,
    y: v.y,
    handleIn: v.handleIn ? { ...v.handleIn } : null,
    handleOut: v.handleOut ? { ...v.handleOut } : null,
    vertexType: v.vertexType,
  };
}

function distance(a: Point, b: Point): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.sqrt(dx * dx + dy * dy);
}
