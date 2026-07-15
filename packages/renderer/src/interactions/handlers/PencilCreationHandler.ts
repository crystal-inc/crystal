import { screenToWorld, getParentWorldOffset } from '@repo/engine/geometry';
import { findFrameAtPoint, type OwnedLocalScene } from '@repo/engine/scene';
import { createNode, type BaseNode, type PathVertex } from '@repo/engine/nodes';
import { computeVertexBounds } from '@repo/engine/paths';
import type { InteractionMode } from '../../types';
import { BaseInputHandler } from '../InteractionLayer';

export class PencilCreationHandler extends BaseInputHandler {
  readonly name = 'pencil-creation';
  readonly priority = 80;

  private rawPoints: [number, number][] = [];
  private isDrawing = false;
  private parentFrameId: string | null = null;
  private parentOffset = { x: 0, y: 0 };
  /** Id of the in-progress LocalScene ghost path node, when one is staged. */
  private ghostId: string | null = null;
  private overlay: OwnedLocalScene | null = null;

  /**
   * Mirror the in-progress stroke into a LocalScene `path` ghost so render-core
   * (and the PixiJS NodeSyncRenderer) paint the preview through the same merged
   * overlay path every other live preview uses — no dedicated preview renderer.
   * The ghost lives at the same parent the committed node will land under, so
   * its on-canvas position matches the final node.
   */
  private updatePreview(): void {
    if (!this.isDrawing || this.rawPoints.length < 2) {
      this.clearGhost();
      return;
    }
    const ghost = this.buildGhost();
    if (this.ghostId === null) {
      this.ghostId = ghost.id;
      this.overlay?.addGhost(ghost, this.parentFrameId);
    } else {
      // Re-stamp geometry as points accumulate: transform tracks the moving
      // bounds and the path component carries the new vertex set.
      this.overlay?.overrideNode(this.ghostId, {
        transform: ghost.components.transform,
        path: ghost.components.path,
      });
    }
  }

  /** Build a `path` node from the accumulated raw points (parent-local). */
  private buildGhost(): BaseNode {
    const vertices: PathVertex[] = this.rawPoints.map(([x, y]) => ({
      x,
      y,
      handleIn: null,
      handleOut: null,
      vertexType: 'straight' as const,
    }));
    const bounds = computeVertexBounds(vertices);
    const normalized = vertices.map((v) => ({
      ...v,
      x: v.x - bounds.minX,
      y: v.y - bounds.minY,
    }));
    const node = createNode('path', {
      transform: {
        x: bounds.minX,
        y: bounds.minY,
        width: Math.max(bounds.maxX - bounds.minX, 1),
        height: Math.max(bounds.maxY - bounds.minY, 1),
      },
    });
    node.components.path = {
      subPaths: [{ vertices: normalized, closed: false }],
      fillRule: 'nonzero',
    };
    return node;
  }

  private clearGhost(): void {
    if (this.ghostId === null) return;
    this.overlay?.remove(this.ghostId);
    this.ghostId = null;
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
    this.overlay = this.context.localScene.forOwner(Symbol('pencil-creation'));
    this.rawPoints = [];

    this.parentFrameId = findFrameAtPoint(graph, worldPoint.x, worldPoint.y);
    if (this.parentFrameId) {
      this.parentOffset = getParentWorldOffset(graph, this.parentFrameId);
    } else {
      this.parentOffset = { x: 0, y: 0 };
    }

    this.rawPoints.push([worldPoint.x - this.parentOffset.x, worldPoint.y - this.parentOffset.y]);
    this.updatePreview();
  }

  onPointerMove(event: PointerEvent, canvas: HTMLCanvasElement): void {
    if (!this.isDrawing) return;
    const worldPoint = this.toWorld(event, canvas);
    this.rawPoints.push([worldPoint.x - this.parentOffset.x, worldPoint.y - this.parentOffset.y]);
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

    // Use raw points directly as straight vertices — no simplification.
    const vertices: PathVertex[] = this.rawPoints.map(([x, y]) => ({
      x,
      y,
      handleIn: null,
      handleOut: null,
      vertexType: 'straight' as const,
    }));

    if (vertices.length < 2) {
      this.reset();
      return;
    }

    const bounds = computeVertexBounds(vertices);
    for (const v of vertices) {
      v.x -= bounds.minX;
      v.y -= bounds.minY;
    }

    const node = createNode('path', {
      transform: {
        x: bounds.minX,
        y: bounds.minY,
        width: Math.max(bounds.maxX - bounds.minX, 1),
        height: Math.max(bounds.maxY - bounds.minY, 1),
      },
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
    this.clearGhost();
    this.overlay?.clear();
    this.overlay = null;
    this.rawPoints = [];
    this.isDrawing = false;
    this.parentFrameId = null;
    this.parentOffset = { x: 0, y: 0 };
  }

  destroy(): void {
    this.reset();
  }
}
