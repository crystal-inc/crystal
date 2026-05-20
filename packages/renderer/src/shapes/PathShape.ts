import { Graphics, GraphicsPath } from 'pixi.js';
import type { PathComponent, SubPath, PathVertex } from '@repo/engine/nodes';
import { booleanExclude } from '@repo/engine/paths';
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
 * Build a `GraphicsPath` populated from a `SubPath[]`. PixiJS's
 * `checkForHoles` flag (the same one its internal SVG parser sets) walks the
 * resulting shape primitives during fill tessellation and turns any fully
 * contained subpath into a hole — matching how SVG renders icons with inner
 * cutouts. With a single subpath the flag has no effect.
 */
function buildGraphicsPath(subPaths: SubPath[], forceClose: boolean): GraphicsPath {
  const path = new GraphicsPath();
  path.checkForHoles = subPaths.length > 1;
  for (const sp of subPaths) {
    drawSubPathInto(path, sp, forceClose);
  }
  return path;
}

/**
 * Resolve which subpaths should be filled, given the path's `fill-rule`.
 *
 * - `evenodd` with multiple subpaths → XOR them via `booleanExclude`. Returns
 *   a clean "outer rings + nested holes" structure that PixiJS's
 *   `checkForHoles` then trivially tessellates with holes. Side effect:
 *   bezier curves are linearized (sampled to polylines) by `polyclip-ts` —
 *   evenodd icons are rarely curve-heavy, so the fidelity loss is acceptable.
 *
 * - `nonzero` (the SVG default) and single-subpath paths → return the
 *   subpaths unchanged. `checkForHoles` handles nested-cutout detection
 *   during tessellation, which matches the SVG nonzero result for the
 *   typical "outer outline + inner cutouts" icon shape.
 */
function resolveFillSubPaths(pathComp: PathComponent): SubPath[] {
  if (pathComp.fillRule === 'evenodd' && pathComp.subPaths.length > 1) {
    return booleanExclude(pathComp.subPaths);
  }
  return pathComp.subPaths;
}

export class PathShape extends BaseShape {
  protected drawShape(g: Graphics): void {
    // Used for strokes (one outline per subpath) and overlay indicators.
    // Raw subpaths preserve curve fidelity and per-region boundaries.
    const pathComp = this.node.components.path;
    if (!pathComp) return;
    g.path(buildGraphicsPath(pathComp.subPaths, false));
  }

  protected redraw(): void {
    this.graphics.clear();
    const pathComp = this.node.components.path;
    // Fill uses the fill-rule-resolved subpaths so holes render correctly.
    const fillPath = pathComp
      ? buildGraphicsPath(resolveFillSubPaths(pathComp), true)
      : null;
    const fills = this.node.components.fills?.fills ?? [];
    drawFills(this.graphics, fills, (g) => {
      if (fillPath) g.path(fillPath);
    }, this.getPatternOpts());
    this.drawStrokes();
  }
}
