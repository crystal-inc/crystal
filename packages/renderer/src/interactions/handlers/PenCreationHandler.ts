import { screenToWorld, getParentWorldOffset } from '@repo/engine/geometry';
import { findFrameAtPoint } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';
import type { PathVertex, SubPath } from '@repo/engine/nodes';
import type { InteractionMode } from '../../types';
import { BaseInputHandler } from '../InteractionLayer';
import type { PenPreviewRenderer } from '../../rendering/PenPreviewRenderer';

export class PenCreationHandler extends BaseInputHandler {
  readonly name = 'pen-creation';
  readonly priority = 80;

  private _isDrawing = false;
  /** Vertices stored in local space (relative to parent offset) */
  private vertices: PathVertex[] = [];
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

  private updatePreview(): void {
    const preview = this.getPreview();
    if (!preview) return;
    if (!this._isDrawing) {
      preview.setPreview(null);
      return;
    }
    preview.setPreview({
      vertices: this.vertices,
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

    const vertex: PathVertex = {
      x: worldPoint.x - this.parentOffset.x,
      y: worldPoint.y - this.parentOffset.y,
      handleIn: null,
      handleOut: null,
      vertexType: 'straight',
    };

    // Check if closing the path (clicking near first vertex)
    if (this.vertices.length > 1) {
      const first = this.vertices[0]!;
      const dx = vertex.x - first.x;
      const dy = vertex.y - first.y;
      if (Math.sqrt(dx * dx + dy * dy) < 8) {
        this.finishPath(true);
        return;
      }
    }

    this.vertices.push(vertex);
    this.syncPathNode();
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

    const last = this.vertices[this.vertices.length - 1];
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

    this.syncPathNode();
    this.updatePreview();
  }

  onPointerUp(_event: PointerEvent, _canvas: HTMLCanvasElement): void {
    this.dragStartPoint = null;
    this.isDragging = false;
  }

  private startDrawing(worldPoint: { x: number; y: number }): void {
    this._isDrawing = true;
    this.vertices = [];

    const state = this.context.state;
    const graph = state.getGraph();

    this.parentFrameId = findFrameAtPoint(graph, worldPoint.x, worldPoint.y);
    if (this.parentFrameId) {
      this.parentOffset = getParentWorldOffset(graph, this.parentFrameId);
    } else {
      this.parentOffset = { x: 0, y: 0 };
    }

    const node = createNode('path', { x: 0, y: 0, width: 0, height: 0 });

    if (this.parentFrameId) {
      state.addNode(node, this.parentFrameId);
    } else {
      state.addNode(node);
    }

    this.createdNodeId = node.id;
    this.unsubKeys = this.context.keyboard.onKeydown(this.onKeyDown);
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (e.key === 'Escape' || e.key === 'Enter') {
      e.stopPropagation();
      this.finishPath(false);
    } else if (e.key === 'Backspace') {
      e.preventDefault();
      this.removeLastVertex();
    } else if (e.key === 'z' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      this.removeLastVertex();
    }
  };

  private removeLastVertex(): void {
    if (this.vertices.length === 0) return;
    this.vertices.pop();
    if (this.vertices.length === 0) {
      this.cancelDrawing();
    } else {
      this.syncPathNode();
      this.updatePreview();
    }
  }

  /** Sync vertices to the scene graph node (for PathShape rendering) */
  private syncPathNode(): void {
    if (!this.createdNodeId || this.vertices.length === 0) return;
    const state = this.context.state;

    // Compute bounding box
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const v of this.vertices) {
      minX = Math.min(minX, v.x);
      minY = Math.min(minY, v.y);
      maxX = Math.max(maxX, v.x);
      maxY = Math.max(maxY, v.y);
      if (v.handleIn) {
        minX = Math.min(minX, v.x + v.handleIn.x);
        minY = Math.min(minY, v.y + v.handleIn.y);
        maxX = Math.max(maxX, v.x + v.handleIn.x);
        maxY = Math.max(maxY, v.y + v.handleIn.y);
      }
      if (v.handleOut) {
        minX = Math.min(minX, v.x + v.handleOut.x);
        minY = Math.min(minY, v.y + v.handleOut.y);
        maxX = Math.max(maxX, v.x + v.handleOut.x);
        maxY = Math.max(maxY, v.y + v.handleOut.y);
      }
    }

    // Create normalized copies for the scene graph (relative to bbox origin)
    const normalizedVertices: PathVertex[] = this.vertices.map((v) => ({
      x: v.x - minX,
      y: v.y - minY,
      handleIn: v.handleIn ? { ...v.handleIn } : null,
      handleOut: v.handleOut ? { ...v.handleOut } : null,
      vertexType: v.vertexType,
    }));

    const subPath: SubPath = { vertices: normalizedVertices, closed: false };

    state.updateComponent(this.createdNodeId, 'path', {
      subPaths: [subPath],
    });
    state.updateComponent(this.createdNodeId, 'transform', {
      x: minX,
      y: minY,
      width: Math.max(maxX - minX, 1),
      height: Math.max(maxY - minY, 1),
    });
  }

  private finishPath(closed: boolean): void {
    if (!this.createdNodeId) return;

    if (this.vertices.length < 2) {
      this.cancelDrawing();
      return;
    }

    // Final sync with closed flag
    const state = this.context.state;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const v of this.vertices) {
      minX = Math.min(minX, v.x);
      minY = Math.min(minY, v.y);
      maxX = Math.max(maxX, v.x);
      maxY = Math.max(maxY, v.y);
    }
    const normalizedVertices: PathVertex[] = this.vertices.map((v) => ({
      x: v.x - minX,
      y: v.y - minY,
      handleIn: v.handleIn ? { ...v.handleIn } : null,
      handleOut: v.handleOut ? { ...v.handleOut } : null,
      vertexType: v.vertexType,
    }));

    state.updateComponent(this.createdNodeId, 'path', {
      subPaths: [{ vertices: normalizedVertices, closed }],
    });
    state.updateComponent(this.createdNodeId, 'transform', {
      x: minX,
      y: minY,
      width: Math.max(maxX - minX, 1),
      height: Math.max(maxY - minY, 1),
    });

    state.select([this.createdNodeId]);
    state.setActiveTool('move');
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
    this.vertices = [];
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
