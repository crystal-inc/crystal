import { Graphics } from 'pixi.js';
import type { BaseNode, SubPath, PathVertex } from '@repo/engine/nodes';
import type { EngineContext } from '../core/EnginePlugin';
import { BaseShape } from './BaseShape';
import { drawFills } from './helpers';

function drawSegment(g: Graphics, from: PathVertex, to: PathVertex): void {
  const hasHandles = from.handleOut !== null || to.handleIn !== null;
  if (!hasHandles) {
    g.lineTo(to.x, to.y);
    return;
  }
  const cp1x = from.x + (from.handleOut?.x ?? 0);
  const cp1y = from.y + (from.handleOut?.y ?? 0);
  const cp2x = to.x + (to.handleIn?.x ?? 0);
  const cp2y = to.y + (to.handleIn?.y ?? 0);
  g.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, to.x, to.y);
}

function drawSubPath(g: Graphics, subPath: SubPath): void {
  const { vertices, closed } = subPath;
  if (vertices.length === 0) return;
  const first = vertices[0]!;
  g.moveTo(first.x, first.y);
  for (let i = 1; i < vertices.length; i++) {
    drawSegment(g, vertices[i - 1]!, vertices[i]!);
  }
  if (closed && vertices.length > 1) {
    drawSegment(g, vertices[vertices.length - 1]!, first);
    g.closePath();
  }
}

export class PathShape extends BaseShape {
  constructor(node: BaseNode, context: EngineContext) {
    super(node, context);
  }

  protected drawShape(g: Graphics, _inset?: number): void {
    const pathComp = this.node.components.path;
    if (!pathComp) return;
    for (const subPath of pathComp.subPaths) {
      drawSubPath(g, subPath);
    }
  }

  // Override redraw for open-path fill behavior
  protected redraw(): void {
    this.graphics.clear();
    this.drawFillsClosing();
    this.drawStrokes();
  }

  // For fills, use drawFills helper but with a callback that always closes subPaths
  private drawFillsClosing(): void {
    const fills = this.node.components.fills?.fills ?? [];
    drawFills(this.graphics, fills, (g) => this.drawShapeClosing(g));
  }

  // Like drawShape but forces all subPaths closed (for fill rendering)
  private drawShapeClosing(g: Graphics): void {
    const pathComp = this.node.components.path;
    if (!pathComp) return;
    for (const subPath of pathComp.subPaths) {
      const { vertices } = subPath;
      if (vertices.length === 0) continue;
      const first = vertices[0]!;
      g.moveTo(first.x, first.y);
      for (let i = 1; i < vertices.length; i++) {
        drawSegment(g, vertices[i - 1]!, vertices[i]!);
      }
      if (vertices.length > 1) {
        drawSegment(g, vertices[vertices.length - 1]!, first);
      }
      g.closePath();
    }
  }
}
