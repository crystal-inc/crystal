import { Graphics } from 'pixi.js';
import type { PathVertex } from '@repo/engine/nodes';
import { screenDistanceToWorld } from '@repo/engine/geometry';
import type { EngineContext } from '../core/EnginePlugin';
import type { DirtyFlags } from '../types';
import { BaseRenderer } from './RenderingLayer';

const VERTEX_SIZE = 6;
const HANDLE_RADIUS = 3;
const PREVIEW_COLOR = 0x0d99ff;
const CONNECT_COLOR = 0xf59e0b; // amber/orange for connect indicator
export const HINT_DIST = 12;   // show circle hint
export const CONNECT_DIST = 5; // show × connect indicator

export interface PenPreviewSubPath {
  vertices: PathVertex[];
  closed: boolean;
}

export interface PenPreviewState {
  vertices: PathVertex[];
  completedSubPaths: PenPreviewSubPath[];
  cursorWorld: { x: number; y: number } | null;
  parentOffset: { x: number; y: number };
}

export class PenPreviewRenderer extends BaseRenderer {
  readonly name = 'pen-preview';
  private graphics!: Graphics;
  private state: PenPreviewState | null = null;

  init(context: EngineContext): void {
    super.init(context);
    this.graphics = new Graphics();
    context.layers.ui.addChild(this.graphics);
  }

  /** Called directly by PenCreationHandler — outside dirty cycle */
  setPreview(state: PenPreviewState | null): void {
    this.state = state;
    this.draw();
    this.context.requestRender();
  }

  shouldUpdate(_dirty: DirtyFlags): boolean {
    // Driven by setPreview(), not dirty flags
    return false;
  }

  update(_dirty: DirtyFlags): void {}

  private draw(): void {
    this.graphics.clear();
    if (!this.state) return;

    const viewport = this.context.state.getViewport();
    const { vertices, completedSubPaths, cursorWorld, parentOffset } = this.state;

    const toScreen = (x: number, y: number) => ({
      x: (x + parentOffset.x) * viewport.scale + viewport.x,
      y: (y + parentOffset.y) * viewport.scale + viewport.y,
    });

    // Collect all vertices for vertex dot rendering
    const allVertices: PathVertex[] = [];

    // Draw completed sub-paths
    for (const sp of completedSubPaths) {
      if (sp.vertices.length < 2) continue;
      const first = sp.vertices[0]!;
      const firstS = toScreen(first.x, first.y);
      this.graphics.moveTo(firstS.x, firstS.y);
      for (let i = 1; i < sp.vertices.length; i++) {
        this.drawSegment(sp.vertices[i - 1]!, sp.vertices[i]!, toScreen);
      }
      this.graphics.stroke({ color: PREVIEW_COLOR, width: 1.5 });
      allVertices.push(...sp.vertices);
    }

    // Draw current sub-path segments
    if (vertices.length >= 2) {
      const first = vertices[0]!;
      const firstS = toScreen(first.x, first.y);
      this.graphics.moveTo(firstS.x, firstS.y);
      for (let i = 1; i < vertices.length; i++) {
        this.drawSegment(vertices[i - 1]!, vertices[i]!, toScreen);
      }
      this.graphics.stroke({ color: PREVIEW_COLOR, width: 1.5 });
    }
    allVertices.push(...vertices);

    if (allVertices.length === 0) return;

    // Draw preview line from last current vertex to cursor
    if (cursorWorld && vertices.length > 0) {
      const last = vertices[vertices.length - 1]!;
      const lastS = toScreen(last.x, last.y);
      const cursorS = {
        x: cursorWorld.x * viewport.scale + viewport.x,
        y: cursorWorld.y * viewport.scale + viewport.y,
      };
      this.graphics.moveTo(lastS.x, lastS.y);
      this.graphics.lineTo(cursorS.x, cursorS.y);
      this.graphics.stroke({ color: PREVIEW_COLOR, width: 1, alpha: 0.4 });
    }

    // Draw handles for last vertex (when dragging to create curves)
    if (vertices.length > 0) {
      const lastVertex = vertices[vertices.length - 1]!;
      if (lastVertex.handleOut) {
        const vS = toScreen(lastVertex.x, lastVertex.y);
        const hOutS = toScreen(
          lastVertex.x + lastVertex.handleOut.x,
          lastVertex.y + lastVertex.handleOut.y,
        );
        this.graphics.moveTo(vS.x, vS.y);
        this.graphics.lineTo(hOutS.x, hOutS.y);
        this.graphics.stroke({ color: PREVIEW_COLOR, width: 1 });
        this.graphics.circle(hOutS.x, hOutS.y, HANDLE_RADIUS);
        this.graphics.fill({ color: 0xffffff });
        this.graphics.stroke({ color: PREVIEW_COLOR, width: 1 });

        if (lastVertex.handleIn) {
          const hInS = toScreen(
            lastVertex.x + lastVertex.handleIn.x,
            lastVertex.y + lastVertex.handleIn.y,
          );
          this.graphics.moveTo(vS.x, vS.y);
          this.graphics.lineTo(hInS.x, hInS.y);
          this.graphics.stroke({ color: PREVIEW_COLOR, width: 1 });
          this.graphics.circle(hInS.x, hInS.y, HANDLE_RADIUS);
          this.graphics.fill({ color: 0xffffff });
          this.graphics.stroke({ color: PREVIEW_COLOR, width: 1 });
        }
      }
    }

    // Draw vertex squares for ALL vertices (completed + current)
    for (const v of allVertices) {
      const s = toScreen(v.x, v.y);
      const half = VERTEX_SIZE / 2;
      this.graphics.rect(s.x - half, s.y - half, VERTEX_SIZE, VERTEX_SIZE);
      this.graphics.fill({ color: 0xffffff });
      this.graphics.stroke({ color: PREVIEW_COLOR, width: 1.5 });
    }

    // Vertex proximity indicators
    if (cursorWorld) {
      const cursorLocal = {
        x: cursorWorld.x - parentOffset.x,
        y: cursorWorld.y - parentOffset.y,
      };
      const hintDist = screenDistanceToWorld(HINT_DIST, viewport);
      const connectDist = screenDistanceToWorld(CONNECT_DIST, viewport);
      for (const v of allVertices) {
        const dist = Math.hypot(cursorLocal.x - v.x, cursorLocal.y - v.y);
        if (dist < hintDist) {
          const s = toScreen(v.x, v.y);
          // Hint circle — "there's a vertex here"
          this.graphics.circle(s.x, s.y, VERTEX_SIZE / 2 + 2);
          this.graphics.stroke({ color: PREVIEW_COLOR, width: 2 });

          // Connect × — "click here will connect"
          if (dist < connectDist) {
            const crossSize = 2.5;
            this.graphics.moveTo(s.x - crossSize, s.y - crossSize);
            this.graphics.lineTo(s.x + crossSize, s.y + crossSize);
            this.graphics.moveTo(s.x + crossSize, s.y - crossSize);
            this.graphics.lineTo(s.x - crossSize, s.y + crossSize);
            this.graphics.stroke({ color: CONNECT_COLOR, width: 1.5, alpha: 0.8 });
          }
          break;
        }
      }
    }
  }

  private drawSegment(
    from: PathVertex,
    to: PathVertex,
    toScreen: (x: number, y: number) => { x: number; y: number },
  ): void {
    const hasHandles = from.handleOut !== null || to.handleIn !== null;
    const toS = toScreen(to.x, to.y);

    if (!hasHandles) {
      this.graphics.lineTo(toS.x, toS.y);
      return;
    }

    const cp1 = toScreen(
      from.x + (from.handleOut?.x ?? 0),
      from.y + (from.handleOut?.y ?? 0),
    );
    const cp2 = toScreen(
      to.x + (to.handleIn?.x ?? 0),
      to.y + (to.handleIn?.y ?? 0),
    );
    this.graphics.bezierCurveTo(cp1.x, cp1.y, cp2.x, cp2.y, toS.x, toS.y);
  }

  destroy(): void {
    this.graphics.destroy();
  }
}
