import {
  invertAffine,
  mapAffinePoint,
  mapAffineVector,
  nodeWorldAffine,
  screenDistanceToWorld,
  type Affine2D,
  type Point,
} from '@repo/engine/geometry';
import { createSetStructureIntent } from '@repo/engine/operations';
import { editPathSubPaths, type PathVertexRef } from '@repo/engine/paths';
import type { SubPath } from '@repo/engine/nodes';
import type { SharedEngineContext } from '../../core/EnginePlugin';
import type { CanvasInteraction } from '../CanvasInteraction';
import { SceneLiveEditSession } from '../SceneLiveEditSession';
import { drawnSceneRead } from '../helpers/drawnSceneRead';
import { isKey } from '../../shortcuts/matching';

const HIT_RADIUS_PX = 8;
const DOUBLE_CLICK_THRESHOLD = 300;

interface SelectedElement {
  type: 'vertex' | 'handleIn' | 'handleOut';
  subPathIndex: number;
  vertexIndex: number;
}

export class PathEditInteraction implements CanvasInteraction {
  private context: SharedEngineContext;
  private selected: SelectedElement | null = null;
  private dragStart: Point | null = null;
  private dragWorldToLocal: Affine2D | null = null;

  // Multi-select support
  private selectedVertices: Set<string> = new Set();
  private dragVertices: PathVertexRef[] = [];

  // Double-click tracking
  private lastClickTime = 0;
  private lastClickVertexKey: string | null = null;

  /**
   * The live-edit session for the current vertex/handle drag: previews the
   * moved subPaths through the interaction's owner-bound projection every frame (committed graph
   * untouched) and lands ONE atomic `commit` on release — so a >500ms pause
   * mid-drag can no longer split the edit into two undo entries. Escape finishes
   * the visible preview through that release path; pointercancel reverts it.
   * `null` between drags. Discrete edits (delete / toggle-vertex-type) don't go
   * through here — they stay one-shot writes.
   */
  private gesture: SceneLiveEditSession | null = null;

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

  private selectedVertexRefs(): PathVertexRef[] {
    return [...this.selectedVertices].map((key) => {
      const [subPathIndex, vertexIndex] = key.split('-').map(Number);
      return { subPathIndex: subPathIndex!, vertexIndex: vertexIndex! };
    });
  }

  /** Arm a fresh live-edit session for a vertex/handle drag. The default overlay
   *  (no `overlay` option) auto-routes the `path` patch to the owned projection
   *  — the generic component-override overlay both renderers merge natively. */
  private beginDrag(worldToLocal: Affine2D): void {
    this.dragWorldToLocal = worldToLocal;
    this.gesture = new SceneLiveEditSession({
      state: this.context.state,
      preview: {
        kind: 'local-scene',
        scene: this.context.localScene.forOwner(Symbol('path-edit')),
      },
    });
    this.gesture.begin();
  }

  /** Clear per-drag state (NOT the persistent vertex selection). */
  private resetDrag(): void {
    this.selected = null;
    this.dragStart = null;
    this.dragWorldToLocal = null;
    this.dragVertices = [];
    this.gesture = null;
  }

  /** Abandon the in-flight drag: release the overlay preview, never commit. */
  private cancelDrag(): void {
    this.gesture?.cancel();
    this.resetDrag();
  }

  private commitSubPaths(pathId: string, subPaths: SubPath[]): void {
    const task = this.context.state.commitEditIntents('Edit path', [
      createSetStructureIntent(
        { kind: 'node', nodeId: pathId },
        {
          kind: 'component-field',
          component: 'path',
          path: ['subPaths'],
        },
        subPaths,
      ),
    ]);
    void this.context.interactionTasks.track(task).catch((error: unknown) => {
      console.error('[PathEditInteraction] path edit failed', error);
    });
  }

  private deleteSelectedVertices(): void {
    if (this.selectedVertices.size === 0) return;
    if (!this.context.interactionTasks.canStart()) return;

    const pathId = this.context.state.getEditingPathId();
    if (!pathId) return;

    const node = this.context.state.getScene().nodes.get(pathId);
    if (!node || !node.components.path) return;

    const filtered = editPathSubPaths(node.components.path.subPaths, {
      kind: 'remove-vertices',
      vertices: this.selectedVertexRefs(),
    });

    if (filtered.length === 0) {
      // All vertices deleted — exit edit mode
      this.context.state.setEditingPathId(null);
      return;
    }

    this.commitSubPaths(pathId, filtered);
    this.selectedVertices.clear();
    this.selected = null;
  }

  private toggleVertexType(si: number, vi: number): void {
    if (!this.context.interactionTasks.canStart()) return;
    const pathId = this.context.state.getEditingPathId();
    if (!pathId) return;

    const node = this.context.state.getScene().nodes.get(pathId);
    if (!node || !node.components.path) return;

    if (!node.components.path.subPaths[si]?.vertices[vi]) return;
    this.commitSubPaths(
      pathId,
      editPathSubPaths(node.components.path.subPaths, {
        kind: 'toggle-vertex-type',
        at: { subPathIndex: si, vertexIndex: vi },
      }),
    );
  }

  onPointerDown(
    event: PointerEvent,
    worldPoint: Point,
    _canvasRect: DOMRect,
  ): boolean {
    const pathId = this.context.state.getEditingPathId();
    if (!pathId) return false;

    const graph = drawnSceneRead(this.context).graph;
    const node = graph.getNode(pathId);
    if (!node || !node.components.path) return false;

    const pathComp = node.components.path;
    const localToWorld = nodeWorldAffine(graph, pathId);
    let worldToLocal: Affine2D;
    try {
      worldToLocal = invertAffine(localToWorld);
    } catch {
      return false;
    }

    // Hit-test vertices and handles (in world space, zoom-adjusted)
    const viewport = this.context.state.getViewport();
    const hitRadius = screenDistanceToWorld(HIT_RADIUS_PX, viewport);
    for (let si = 0; si < pathComp.subPaths.length; si++) {
      const subPath = pathComp.subPaths[si]!;
      for (let vi = 0; vi < subPath.vertices.length; vi++) {
        const v = subPath.vertices[vi]!;
        const vWorld = mapAffinePoint(localToWorld, v);

        // Check handleIn
        if (v.handleIn) {
          const handleWorld = mapAffinePoint(localToWorld, {
            x: v.x + v.handleIn.x,
            y: v.y + v.handleIn.y,
          });
          if (distance(worldPoint, handleWorld) < hitRadius) {
            this.selected = {
              type: 'handleIn',
              subPathIndex: si,
              vertexIndex: vi,
            };
            this.dragStart = worldPoint;
            this.beginDrag(worldToLocal);
            return true;
          }
        }

        // Check handleOut
        if (v.handleOut) {
          const handleWorld = mapAffinePoint(localToWorld, {
            x: v.x + v.handleOut.x,
            y: v.y + v.handleOut.y,
          });
          if (distance(worldPoint, handleWorld) < hitRadius) {
            this.selected = {
              type: 'handleOut',
              subPathIndex: si,
              vertexIndex: vi,
            };
            this.dragStart = worldPoint;
            this.beginDrag(worldToLocal);
            return true;
          }
        }

        // Check vertex
        if (distance(worldPoint, vWorld) < hitRadius) {
          const key = this.vertexKey(si, vi);
          const now = Date.now();

          // Double-click detection
          if (
            this.lastClickVertexKey === key &&
            now - this.lastClickTime < DOUBLE_CLICK_THRESHOLD
          ) {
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
          this.dragVertices = this.selectedVertexRefs();

          this.beginDrag(worldToLocal);
          return true;
        }
      }
    }

    // Click on nothing — exit edit mode
    this.context.state.setEditingPathId(null);
    return false;
  }

  onPointerMove(
    _event: PointerEvent,
    worldPoint: Point,
    _canvasRect: DOMRect,
  ): void {
    if (!this.selected || !this.dragStart || !this.dragWorldToLocal) return;

    const pathId = this.context.state.getEditingPathId();
    if (!pathId) return;

    const node = this.context.state.getScene().nodes.get(pathId);
    if (!node || !node.components.path) return;

    const { x: dx, y: dy } = mapAffineVector(this.dragWorldToLocal, {
      x: worldPoint.x - this.dragStart.x,
      y: worldPoint.y - this.dragStart.y,
    });

    const subPaths =
      this.selected.type === 'vertex'
        ? editPathSubPaths(node.components.path.subPaths, {
            kind: 'translate-vertices',
            vertices: this.dragVertices,
            dx,
            dy,
          })
        : editPathSubPaths(node.components.path.subPaths, {
            kind: 'translate-handle',
            at: {
              subPathIndex: this.selected.subPathIndex,
              vertexIndex: this.selected.vertexIndex,
            },
            handle: this.selected.type === 'handleIn' ? 'in' : 'out',
            dx,
            dy,
          });

    // Preview the moved path on the ephemeral overlay; the committed graph is
    // written only when the gesture lands.
    this.gesture?.preview([
      createSetStructureIntent(
        { kind: 'node', nodeId: pathId },
        {
          kind: 'component-field',
          component: 'path',
          path: ['subPaths'],
        },
        subPaths,
      ),
    ]);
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

    // try/finally: a thrown AtomicError must not leave a stuck overlay preview or
    // a handler that still thinks the gesture is live. cancel() in the finally
    // clears the overlay whether commit landed, threw, or was skipped.
    try {
      await gesture.commit('Edit path');
    } finally {
      this.resetDrag();
    }
  }

  destroy(): void {
    this.gesture?.cancel();
    this.resetDrag();
    this.selectedVertices.clear();
    this.unsubKeyboard?.();
  }
}

function distance(a: Point, b: Point): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.sqrt(dx * dx + dy * dy);
}
