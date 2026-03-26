import type { Point } from '@repo/engine/geometry';
import type { PathVertex } from '@repo/engine/nodes';
import type { EngineContext } from '../../core/EnginePlugin';
import type { CanvasInteraction } from '../CanvasInteraction';

const HIT_RADIUS = 8;

interface SelectedElement {
  type: 'vertex' | 'handleIn' | 'handleOut';
  subPathIndex: number;
  vertexIndex: number;
}

export class PathEditInteraction implements CanvasInteraction {
  private context: EngineContext;
  private selected: SelectedElement | null = null;
  private dragStart: Point | null = null;
  private originalVertex: PathVertex | null = null;

  constructor(context: EngineContext) {
    this.context = context;
  }

  onPointerDown(_event: PointerEvent, worldPoint: Point, _canvasRect: DOMRect): boolean {
    const pathId = this.context.state.getEditingPathId();
    if (!pathId) return false;

    const node = this.context.state.getScene().nodes.get(pathId);
    if (!node || !node.components.path) return false;

    const pathComp = node.components.path;
    const t = node.components.transform;

    // Hit-test vertices and handles (in world space)
    for (let si = 0; si < pathComp.subPaths.length; si++) {
      const subPath = pathComp.subPaths[si]!;
      for (let vi = 0; vi < subPath.vertices.length; vi++) {
        const v = subPath.vertices[vi]!;
        const vWorld = { x: v.x + t.x, y: v.y + t.y };

        // Check handleIn
        if (v.handleIn) {
          const hx = vWorld.x + v.handleIn.x;
          const hy = vWorld.y + v.handleIn.y;
          if (distance(worldPoint, { x: hx, y: hy }) < HIT_RADIUS) {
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
          if (distance(worldPoint, { x: hx, y: hy }) < HIT_RADIUS) {
            this.selected = { type: 'handleOut', subPathIndex: si, vertexIndex: vi };
            this.dragStart = worldPoint;
            this.originalVertex = cloneVertex(v);
            return true;
          }
        }

        // Check vertex
        if (distance(worldPoint, vWorld) < HIT_RADIUS) {
          this.selected = { type: 'vertex', subPathIndex: si, vertexIndex: vi };
          this.dragStart = worldPoint;
          this.originalVertex = cloneVertex(v);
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

    const v = subPaths[this.selected.subPathIndex]!.vertices[this.selected.vertexIndex]!;

    if (this.selected.type === 'vertex') {
      v.x = this.originalVertex.x + dx;
      v.y = this.originalVertex.y + dy;
    } else if (this.selected.type === 'handleOut') {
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

    this.context.state.updateComponent(pathId, 'path', { subPaths });
  }

  onPointerUp(_event: PointerEvent): void {
    this.selected = null;
    this.dragStart = null;
    this.originalVertex = null;
  }

  destroy(): void {
    this.selected = null;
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
