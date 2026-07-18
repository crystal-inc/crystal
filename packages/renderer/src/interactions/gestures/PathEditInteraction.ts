import { screenDistanceToWorld, type Point } from '@repo/engine/geometry';
import type { PathComponent, PathVertex, SubPath } from '@repo/engine/nodes';
import type { SharedEngineContext } from '../../core/EnginePlugin';
import type { CanvasInteraction } from '../CanvasInteraction';
import { NodeLiveEditSession } from '../NodeLiveEditSession';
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

  /**
   * The live-edit session for the current vertex/handle drag: previews the
   * moved subPaths through the interaction's owner-bound projection every frame (committed graph
   * untouched) and lands ONE atomic `commit` on release — so a >500ms pause
   * mid-drag can no longer split the edit into two undo entries, and Escape /
   * pointercancel revert cleanly. `null` between drags. Discrete edits (delete /
   * toggle-vertex-type) don't go through here — they stay one-shot writes.
   */
  private gesture: NodeLiveEditSession | null = null;
  /** Committed subPaths (JSON) at drag start — the no-op guard: a release that
   *  didn't actually move the path must not create an undo entry. */
  private dragStartSubPathsJson: string | null = null;
  /** subPaths previewed on the last pointermove — compared against the start
   *  snapshot on release to decide whether to commit. */
  private lastPreviewedSubPaths: SubPath[] | null = null;

  private unsubKeyboard?: () => void;

  constructor(context: SharedEngineContext) {
    this.context = context;
    this.unsubKeyboard = context.keyboard.onKeydown((e: KeyboardEvent) => {
      // Escape aborts an in-flight drag (revert to the committed path). Checked
      // before the vertex-selection guard because a handle drag carries no
      // `selectedVertices` entry.
      if (this.gesture && isKey(e, ['escape'])) {
        e.preventDefault();
        this.cancelDrag();
        return;
      }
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

  /** Arm a fresh live-edit session for a vertex/handle drag. The default overlay
   *  (no `overlay` option) auto-routes the `path` patch to the owned projection
   *  — the generic component-override overlay both renderers merge natively. */
  private beginDrag(pathComp: PathComponent): void {
    this.gesture = new NodeLiveEditSession({
      presence: this.context.presence,
      state: this.context.state,
      localScene: this.context.localScene.forOwner(Symbol('path-edit')),
    });
    this.gesture.begin();
    this.dragStartSubPathsJson = JSON.stringify(pathComp.subPaths);
    this.lastPreviewedSubPaths = null;
  }

  /** Clear per-drag state (NOT the persistent vertex selection). */
  private resetDrag(): void {
    this.selected = null;
    this.dragStart = null;
    this.originalVertex = null;
    this.originalVertices.clear();
    this.gesture = null;
    this.dragStartSubPathsJson = null;
    this.lastPreviewedSubPaths = null;
  }

  /** Abandon the in-flight drag: release the overlay preview, never commit. */
  private cancelDrag(): void {
    this.gesture?.cancel();
    this.resetDrag();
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
            this.selected = {
              type: 'handleIn',
              subPathIndex: si,
              vertexIndex: vi,
            };
            this.dragStart = worldPoint;
            this.originalVertex = cloneVertex(v);
            this.beginDrag(pathComp);
            return true;
          }
        }

        // Check handleOut
        if (v.handleOut) {
          const hx = vWorld.x + v.handleOut.x;
          const hy = vWorld.y + v.handleOut.y;
          if (distance(worldPoint, { x: hx, y: hy }) < hitRadius) {
            this.selected = {
              type: 'handleOut',
              subPathIndex: si,
              vertexIndex: vi,
            };
            this.dragStart = worldPoint;
            this.originalVertex = cloneVertex(v);
            this.beginDrag(pathComp);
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

          this.beginDrag(pathComp);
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

    // Preview the moved path on the ephemeral overlay — the committed graph is
    // NEVER written mid-drag. `{ ...pathComp, subPaths }` is the FULL path
    // component (new subPaths, committed fillRule); the gesture auto-routes it
    // to the owned projection, which both renderers merge live.
    this.lastPreviewedSubPaths = subPaths;
    this.gesture?.preview({
      kind: 'node',
      id: pathId,
      patch: { path: { ...pathComp, subPaths } },
    });
  }

  async onPointerUp(event: PointerEvent): Promise<void> {
    const gesture = this.gesture;
    if (!gesture) {
      this.resetDrag();
      return;
    }

    // pointercancel abandons the gesture — no commit, revert to committed path.
    if (event.type === 'pointercancel') {
      this.cancelDrag();
      return;
    }

    // Only commit when the path actually moved: a bare click (no pointermove) or
    // a drag that returned to its start produces no undo entry.
    const changed =
      this.lastPreviewedSubPaths !== null && JSON.stringify(this.lastPreviewedSubPaths) !== this.dragStartSubPathsJson;

    // try/finally: a thrown AtomicError must not leave a stuck overlay preview or
    // a handler that still thinks the gesture is live. cancel() in the finally
    // clears the overlay whether commit landed, threw, or was skipped.
    try {
      if (changed) {
        await gesture.commit('Edit path');
      } else {
        gesture.cancel();
      }
    } finally {
      this.resetDrag();
    }
  }

  destroy(): void {
    this.gesture?.cancel();
    this.selected = null;
    this.selectedVertices.clear();
    this.originalVertices.clear();
    this.gesture = null;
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
