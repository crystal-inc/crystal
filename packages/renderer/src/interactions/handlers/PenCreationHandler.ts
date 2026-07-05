import { screenToWorld, getParentWorldOffset, screenDistanceToWorld } from '@repo/engine/geometry';
import { findFrameAtPoint } from '@repo/engine/scene';
import { createNode, type PathVertex } from '@repo/engine/nodes';
import { computeVertexBounds, normalizeVertices } from '@repo/engine/paths';
import type { InteractionMode } from '../../types';
import { BaseInputHandler } from '../InteractionLayer';
import {
  CONNECT_DIST,
  type PenPreviewRenderer,
  type PenPreviewState,
} from '../../rendering/PenPreviewRenderer';
import { isKey } from '../../shortcuts/matching';

interface SubPath {
  vertices: PathVertex[];
  closed: boolean;
}

function straightVertex(x: number, y: number): PathVertex {
  return { x, y, handleIn: null, handleOut: null, vertexType: 'straight' };
}

export class PenCreationHandler extends BaseInputHandler {
  readonly name = 'pen-creation';
  readonly priority = 80;

  private _isDrawing = false;
  /** Completed sub-paths */
  private completedSubPaths: SubPath[] = [];
  /** Currently being drawn */
  private currentVertices: PathVertex[] = [];
  private createdNodeId: string | null = null;
  private parentFrameId: string | null = null;
  private parentOffset = { x: 0, y: 0 };
  private dragStartPoint: { x: number; y: number } | null = null;
  private isDragging = false;
  private cursorWorld: { x: number; y: number } | null = null;
  private unsubKeys?: () => void;

  private getPreview(): PenPreviewRenderer | undefined {
    return this.context.getPlugin<PenPreviewRenderer>('pen-preview');
  }

  /**
   * The live in-progress pen-creation state, or null when no pen gesture is
   * active. The SAME shape `setPreview` hands the PixiJS `PenPreviewRenderer`,
   * exposed so the engine chrome builder (`collectPenCreationChrome`, 9b.12) can
   * read it each frame and emit the creation chrome onto the chrome channel — the
   * path that survives the render-core flip when `PenPreviewRenderer` stops
   * running. Returns a fresh snapshot each call (live arrays referenced by value,
   * not cloned — the caller only reads).
   */
  getPenPreviewState(): PenPreviewState | null {
    if (!this._isDrawing) return null;
    return {
      vertices: this.currentVertices,
      completedSubPaths: this.completedSubPaths,
      cursorWorld: this.cursorWorld,
      parentOffset: this.parentOffset,
    };
  }

  private updatePreview(): void {
    const preview = this.getPreview();
    if (!preview) return;
    if (!this._isDrawing) {
      preview.setPreview(null);
      return;
    }
    preview.setPreview({
      vertices: this.currentVertices,
      completedSubPaths: this.completedSubPaths,
      cursorWorld: this.cursorWorld,
      parentOffset: this.parentOffset,
    });
  }

  isActiveInMode(mode: InteractionMode): boolean {
    return mode === 'draw' || mode === 'select';
  }

  canHandle(_event: PointerEvent, _canvas: HTMLCanvasElement): boolean {
    if (this._isDrawing) return true;
    const { activeTool, activeSubTool } = this.context.state.getActiveTool();
    return activeTool === 'pen' && activeSubTool === 'pen';
  }

  onPointerDown(event: PointerEvent, canvas: HTMLCanvasElement): void {
    const worldPoint = this.toWorld(event, canvas);

    if (!this._isDrawing) {
      this.startDrawing(worldPoint);
    }

    this.dragStartPoint = worldPoint;
    this.isDragging = false;
    this.cursorWorld = worldPoint;

    const localX = worldPoint.x - this.parentOffset.x;
    const localY = worldPoint.y - this.parentOffset.y;

    const viewport = this.context.state.getViewport();
    const connectDist = screenDistanceToWorld(CONNECT_DIST, viewport);
    const hit = this.findHitVertex((v) => Math.hypot(localX - v.x, localY - v.y) < connectDist);

    if (hit && this.currentVertices.length >= 1) {
      // Connect to existing vertex, complete current sub-path, lift pen
      this.currentVertices.push(straightVertex(hit.x, hit.y));
      this.completeCurrentSubPath(false);
      return;
    }

    this.currentVertices.push(straightVertex(localX, localY));
    this.commitToSceneGraph();
    this.updatePreview();
  }

  onPointerMove(event: PointerEvent, canvas: HTMLCanvasElement): void {
    if (!this._isDrawing) return;

    const worldPoint = this.toWorld(event, canvas);
    this.cursorWorld = worldPoint;

    this.updatePreview();

    // If not dragging (between clicks), just track cursor for preview line
    if (!this.dragStartPoint) return;

    const dx = worldPoint.x - this.dragStartPoint.x;
    const dy = worldPoint.y - this.dragStartPoint.y;

    if (Math.sqrt(dx * dx + dy * dy) > 2) {
      this.isDragging = true;
    }

    if (!this.isDragging) return;

    const last = this.currentVertices[this.currentVertices.length - 1];
    if (!last) return;

    let handleOutX = dx;
    let handleOutY = dy;

    // Shift constrains to 45 degree increments
    if (event.shiftKey) {
      const angle = Math.atan2(handleOutY, handleOutX);
      const snapped = Math.round(angle / (Math.PI / 4)) * (Math.PI / 4);
      const length = Math.sqrt(handleOutX * handleOutX + handleOutY * handleOutY);
      handleOutX = Math.cos(snapped) * length;
      handleOutY = Math.sin(snapped) * length;
    }

    if (event.altKey) {
      last.handleOut = { x: handleOutX, y: handleOutY };
      last.vertexType = 'disconnected';
    } else {
      last.handleOut = { x: handleOutX, y: handleOutY };
      last.handleIn = { x: -handleOutX, y: -handleOutY };
      last.vertexType = 'mirrored';
    }

    this.commitToSceneGraph();
    this.updatePreview();
  }

  onPointerUp(_event: PointerEvent, _canvas: HTMLCanvasElement): void {
    this.dragStartPoint = null;
    this.isDragging = false;
  }

  /** Finds first hit vertex across current + completed sub-paths */
  private findHitVertex(hitTest: (v: PathVertex) => boolean): PathVertex | null {
    for (const v of this.currentVertices) {
      if (hitTest(v)) return v;
    }
    for (const sp of this.completedSubPaths) {
      for (const v of sp.vertices) {
        if (hitTest(v)) return v;
      }
    }
    return null;
  }

  /** Completes the current sub-path (closed or open) without finalizing the element */
  private completeCurrentSubPath(closed: boolean): void {
    if (this.currentVertices.length < 2) return;

    this.completedSubPaths.push({
      vertices: [...this.currentVertices],
      closed,
    });
    this.currentVertices = [];
    this.commitToSceneGraph();
    this.updatePreview();
  }

  private startDrawing(worldPoint: { x: number; y: number }): void {
    this._isDrawing = true;
    this.currentVertices = [];
    this.completedSubPaths = [];

    const state = this.context.state;
    const graph = state.getGraph();

    this.parentFrameId = findFrameAtPoint(graph, worldPoint.x, worldPoint.y);
    if (this.parentFrameId) {
      this.parentOffset = getParentWorldOffset(graph, this.parentFrameId);
    } else {
      this.parentOffset = { x: 0, y: 0 };
    }

    const node = createNode('path', { transform: { x: 0, y: 0, width: 0, height: 0 } });

    if (this.parentFrameId) {
      state.addNode(node, this.parentFrameId);
    } else {
      state.addNode(node);
    }

    this.createdNodeId = node.id;
    this.unsubKeys = this.context.keyboard.onKeydown(this.onKeyDown);
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (isKey(e, ['escape', 'enter'])) {
      e.stopPropagation();
      this.finishPath();
    } else if (isKey(e, 'backspace')) {
      e.preventDefault();
      this.removeLastVertex();
    } else if (isKey(e, 'z') && isKey(e, 'ctrl')) {
      e.preventDefault();
      this.removeLastVertex();
    }
  };

  private removeLastVertex(): void {
    if (this.currentVertices.length > 0) {
      this.currentVertices.pop();
      if (this.currentVertices.length === 0 && this.completedSubPaths.length === 0) {
        this.cancelDrawing();
      } else {
        this.commitToSceneGraph();
        this.updatePreview();
      }
    } else if (this.completedSubPaths.length > 0) {
      // Undo the last completed sub-path — bring it back as current
      const last = this.completedSubPaths.pop()!;
      this.currentVertices = last.vertices;
      this.commitToSceneGraph();
      this.updatePreview();
    }
  }

  /** Builds all sub-paths (completed + current) and commits to scene graph */
  private commitToSceneGraph(): void {
    if (!this.createdNodeId) return;

    const allSubPaths = this.getAllSubPaths();
    if (allSubPaths.length === 0) return;

    // Collect all vertices for bounds computation
    const allVertices = allSubPaths.flatMap((sp) => sp.vertices);
    if (allVertices.length === 0) return;

    const bounds = computeVertexBounds(allVertices);

    const normalizedSubPaths = allSubPaths.map((sp) => ({
      vertices: normalizeVertices(sp.vertices, bounds),
      closed: sp.closed,
    }));

    const state = this.context.state;
    state.updateComponent(this.createdNodeId, 'path', {
      subPaths: normalizedSubPaths,
      fillRule: 'nonzero',
    });
    state.updateComponent(this.createdNodeId, 'transform', {
      x: bounds.minX,
      y: bounds.minY,
      width: Math.max(bounds.maxX - bounds.minX, 1),
      height: Math.max(bounds.maxY - bounds.minY, 1),
    });
  }

  private getAllSubPaths(): SubPath[] {
    const all = [...this.completedSubPaths];
    if (this.currentVertices.length >= 2) {
      all.push({ vertices: this.currentVertices, closed: false });
    }
    return all;
  }

  private finishPath(): void {
    if (!this.createdNodeId) return;

    // Include current sub-path if it has vertices
    if (this.currentVertices.length >= 2) {
      this.completedSubPaths.push({
        vertices: [...this.currentVertices],
        closed: false,
      });
      this.currentVertices = [];
    }

    if (this.completedSubPaths.length === 0) {
      this.cancelDrawing();
      return;
    }

    this.commitToSceneGraph();
    this.context.state.select([this.createdNodeId]);
    this.context.state.setActiveTool('move');
    this.reset();
  }

  private cancelDrawing(): void {
    if (this.createdNodeId) {
      this.context.state.removeNode(this.createdNodeId);
    }
    this.reset();
  }

  private reset(): void {
    this.unsubKeys?.();
    this.unsubKeys = undefined;
    this._isDrawing = false;
    this.currentVertices = [];
    this.completedSubPaths = [];
    this.createdNodeId = null;
    this.parentFrameId = null;
    this.parentOffset = { x: 0, y: 0 };
    this.dragStartPoint = null;
    this.isDragging = false;
    this.cursorWorld = null;
    this.updatePreview();
  }

  private toWorld(event: PointerEvent, canvas: HTMLCanvasElement) {
    const rect = canvas.getBoundingClientRect();
    const viewport = this.context.state.getViewport();
    return screenToWorld(event.clientX - rect.left, event.clientY - rect.top, viewport);
  }

  destroy(): void {
    if (this.createdNodeId) {
      this.context.state.removeNode(this.createdNodeId);
    }
    this.reset();
  }
}
