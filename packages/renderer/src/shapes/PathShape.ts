import { Graphics, GraphicsPath } from 'pixi.js';
import type { SubPath, PathVertex } from '@repo/engine/nodes';
import { BaseShape } from './BaseShape';
import { drawFills } from './helpers';

function drawSegmentInto(p: GraphicsPath, from: PathVertex, to: PathVertex): void {
  const hasHandles = from.handleOut !== null || to.handleIn !== null;
  if (!hasHandles) {
    p.lineTo(to.x, to.y);
    return;
  }
  const cp1x = from.x + (from.handleOut?.x ?? 0);
  const cp1y = from.y + (from.handleOut?.y ?? 0);
  const cp2x = to.x + (to.handleIn?.x ?? 0);
  const cp2y = to.y + (to.handleIn?.y ?? 0);
  p.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, to.x, to.y);
}

function drawSubPathInto(p: GraphicsPath, subPath: SubPath, forceClose = false): void {
  const { vertices, closed } = subPath;
  if (vertices.length === 0) return;
  const first = vertices[0]!;
  p.moveTo(first.x, first.y);
  for (let i = 1; i < vertices.length; i++) {
    drawSegmentInto(p, vertices[i - 1]!, vertices[i]!);
  }
  if ((closed || forceClose) && vertices.length > 1) {
    drawSegmentInto(p, vertices[vertices.length - 1]!, first);
    p.closePath();
  }
}

/**
 * Build a `GraphicsPath` populated from a `SubPath[]`.
 *
 * Multi-subpath paths typically encode an outer outline + inner cutouts
 * (SVG icons with hollow regions). PixiJS's `checkForHoles` walks the
 * resulting shape primitives during fill tessellation and turns any
 * fully-contained subpath into a hole — matching the SVG fill result
 * for both `nonzero` and `evenodd` whenever subpaths are nested, which
 * covers virtually every real icon. `PathComponent.fillRule` is
 * intentionally not consulted here: PixiJS has no native fill-rule
 * support, and the rare path that would render differently
 * (overlapping-but-not-nested subpaths under `evenodd`) is vanishingly
 * uncommon in real icon SVGs.
 */
function buildGraphicsPath(subPaths: SubPath[], forceClose: boolean): GraphicsPath {
  const path = new GraphicsPath();
  path.checkForHoles = subPaths.length > 1;
  for (const sp of subPaths) {
    drawSubPathInto(path, sp, forceClose);
  }
  return path;
}

export class PathShape extends BaseShape {
  protected drawShape(g: Graphics): void {
    // Stroke + overlay indicators — raw subpaths preserve curve fidelity
    // and per-region boundaries (each subpath outlined independently).
    const pathComp = this.node.components.path;
    if (!pathComp) return;
    g.path(buildGraphicsPath(pathComp.subPaths, false));
  }

  protected redraw(): void {
    this.graphics.clear();
    const pathComp = this.node.components.path;
    // Fill uses the same subpaths force-closed; checkForHoles handles the
    // outer-vs-hole detection during tessellation.
    const fillPath = pathComp ? buildGraphicsPath(pathComp.subPaths, true) : null;
    const fills = this.node.components.fills?.fills ?? [];
    drawFills(this.graphics, fills, (g) => {
      if (fillPath) g.path(fillPath);
    }, this.getPatternOpts());
    this.drawStrokes();
  }
}
