import { Graphics } from 'pixi.js';
import type { SubPath, PathVertex } from '@repo/engine/nodes';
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

function drawSubPath(g: Graphics, subPath: SubPath, forceClose = false): void {
  const { vertices, closed } = subPath;
  if (vertices.length === 0) return;
  const first = vertices[0]!;
  g.moveTo(first.x, first.y);
  for (let i = 1; i < vertices.length; i++) {
    drawSegment(g, vertices[i - 1]!, vertices[i]!);
  }
  if ((closed || forceClose) && vertices.length > 1) {
    drawSegment(g, vertices[vertices.length - 1]!, first);
    g.closePath();
  }
}

export class PathShape extends BaseShape {
  protected drawShape(g: Graphics): void {
    const pathComp = this.node.components.path;
    if (!pathComp) return;
    for (const subPath of pathComp.subPaths) {
      drawSubPath(g, subPath);
    }
  }

  protected redraw(): void {
    this.graphics.clear();
    // Fills: force-close open subPaths (Figma behavior)
    const fills = this.node.components.fills?.fills ?? [];
    drawFills(this.graphics, fills, (g) => {
      const pathComp = this.node.components.path;
      if (!pathComp) return;
      for (const subPath of pathComp.subPaths) {
        drawSubPath(g, subPath, true);
      }
    }, this.getPatternOpts());
    // Strokes: respect actual closed/open state
    this.drawStrokes();
  }
}
