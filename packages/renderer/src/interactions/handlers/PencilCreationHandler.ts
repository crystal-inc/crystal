import { screenToWorld, getParentWorldOffset } from '@repo/engine/geometry';
import { findFrameAtPoint } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';
import { simplifyPath, fitCurve, smoothingToTolerance } from '@repo/engine/paths';
import type { InteractionMode } from '../../types';
import { BaseInputHandler } from '../InteractionLayer';
import type { PencilPreviewRenderer } from '../../rendering/PencilPreviewRenderer';

export class PencilCreationHandler extends BaseInputHandler {
  readonly name = 'pencil-creation';
  readonly priority = 80;

  private rawPoints: [number, number][] = [];
  private isDrawing = false;
  private parentFrameId: string | null = null;
  private parentOffset = { x: 0, y: 0 };

  private getPreview(): PencilPreviewRenderer | undefined {
    return this.context.getPlugin<PencilPreviewRenderer>('pencil-preview');
  }

  private updatePreview(): void {
    const preview = this.getPreview();
    if (!preview) return;
    if (!this.isDrawing || this.rawPoints.length < 2) {
      preview.setPreview(null);
      return;
    }
    preview.setPreview({
      rawPoints: this.rawPoints,
      parentOffset: this.parentOffset,
    });
  }

  isActiveInMode(mode: InteractionMode): boolean {
    return mode === 'draw' || mode === 'select';
  }

  canHandle(_event: PointerEvent, _canvas: HTMLCanvasElement): boolean {
    const { activeTool, activeSubTool } = this.context.state.getActiveTool();
    return activeTool === 'pen' && activeSubTool === 'pencil';
  }

  onPointerDown(event: PointerEvent, canvas: HTMLCanvasElement): void {
    const worldPoint = this.toWorld(event, canvas);
    const state = this.context.state;
    const graph = state.getGraph();

    this.isDrawing = true;
    this.rawPoints = [];

    this.parentFrameId = findFrameAtPoint(graph, worldPoint.x, worldPoint.y);
    if (this.parentFrameId) {
      this.parentOffset = getParentWorldOffset(graph, this.parentFrameId);
    } else {
      this.parentOffset = { x: 0, y: 0 };
    }

    this.rawPoints.push([
      worldPoint.x - this.parentOffset.x,
      worldPoint.y - this.parentOffset.y,
    ]);
    this.updatePreview();
  }

  onPointerMove(event: PointerEvent, canvas: HTMLCanvasElement): void {
    if (!this.isDrawing) return;
    const worldPoint = this.toWorld(event, canvas);
    this.rawPoints.push([
      worldPoint.x - this.parentOffset.x,
      worldPoint.y - this.parentOffset.y,
    ]);
    this.updatePreview();
  }

  onPointerUp(_event: PointerEvent, _canvas: HTMLCanvasElement): void {
    if (!this.isDrawing) return;
    this.isDrawing = false;

    if (this.rawPoints.length < 2) {
      this.reset();
      return;
    }

    const state = this.context.state;
    const { pencilSmoothing } = state.getToolOptions();
    const tolerance = smoothingToTolerance(pencilSmoothing);

    const simplified = simplifyPath(this.rawPoints, tolerance);
    const vertices = fitCurve(simplified);

    if (vertices.length < 2) {
      this.reset();
      return;
    }

    // Calculate bounds
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const v of vertices) {
      minX = Math.min(minX, v.x);
      minY = Math.min(minY, v.y);
      maxX = Math.max(maxX, v.x);
      maxY = Math.max(maxY, v.y);
    }

    // Normalize vertices relative to bounding box origin
    for (const v of vertices) {
      v.x -= minX;
      v.y -= minY;
    }

    const node = createNode('path', {
      x: minX,
      y: minY,
      width: Math.max(maxX - minX, 1),
      height: Math.max(maxY - minY, 1),
    });

    if (this.parentFrameId) {
      state.addNode(node, this.parentFrameId);
    } else {
      state.addNode(node);
    }

    state.updateComponent(node.id, 'path', {
      subPaths: [{ vertices, closed: false }],
      fillRule: 'nonzero',
    });

    state.select([node.id]);
    state.setActiveTool('move');
    this.reset();
  }

  private toWorld(event: PointerEvent, canvas: HTMLCanvasElement) {
    const rect = canvas.getBoundingClientRect();
    const viewport = this.context.state.getViewport();
    return screenToWorld(event.clientX - rect.left, event.clientY - rect.top, viewport);
  }

  private reset(): void {
    this.rawPoints = [];
    this.isDrawing = false;
    this.parentFrameId = null;
    this.parentOffset = { x: 0, y: 0 };
    this.updatePreview();
  }

  destroy(): void {
    this.reset();
  }
}
