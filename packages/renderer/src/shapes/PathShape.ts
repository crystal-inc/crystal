import { Graphics, GraphicsPath } from 'pixi.js';
import type { PathComponent, SubPath, PathVertex } from '@repo/engine/nodes';
import { booleanExclude, computeSubPathsBounds } from '@repo/engine/paths';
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

interface Bbox { minX: number; minY: number; maxX: number; maxY: number }

function bboxesOverlap(a: Bbox, b: Bbox): boolean {
  return a.minX < b.maxX && a.maxX > b.minX && a.minY < b.maxY && a.maxY > b.minY;
}

function bboxContains(outer: Bbox, inner: Bbox): boolean {
  return outer.minX <= inner.minX && outer.maxX >= inner.maxX
    && outer.minY <= inner.minY && outer.maxY >= inner.maxY;
}

/**
 * Cheap topology probe: does the path contain any pair of subpaths that
 * overlap each other without one containing the other? Uses the convex-hull
 * bbox of anchors + bezier handles — a guaranteed upper bound on curve
 * extent. False positives are possible (bboxes overlap but the curves
 * themselves don't); each still produces a visually correct fill, just
 * pays an unnecessary XOR. False negatives are NOT possible, which is the
 * property the fill-rule=evenodd fallback depends on.
 */
export function hasOverlappingNonNestedSubPaths(subPaths: SubPath[]): boolean {
  if (subPaths.length < 2) return false;
  // `computeSubPathsBounds([sp])` returns the convex-hull bbox of anchors +
  // bezier handles — a guaranteed upper bound on actual curve extent.
  // Vertex-only would UNDER-estimate when handles fan out (e.g. a circle
  // with horizontal handles between top/bottom anchors), producing false
  // negatives that skip the XOR fallback for fill-rule=evenodd overlap.
  const bboxes = subPaths.map((sp) => computeSubPathsBounds([sp]));
  for (let i = 0; i < bboxes.length; i++) {
    for (let j = i + 1; j < bboxes.length; j++) {
      const a = bboxes[i]!;
      const b = bboxes[j]!;
      if (bboxesOverlap(a, b) && !bboxContains(a, b) && !bboxContains(b, a)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Resolve which subpaths PixiJS should fill, given the path's fill-rule.
 *
 * PixiJS's `checkForHoles` is containment-based: a subpath fully contained
 * inside another becomes a hole. That covers virtually every real icon
 * (outer outline + nested cutouts), independent of fill-rule. The one
 * topology it gets wrong is `fill-rule=evenodd` with overlapping subpaths
 * that don't nest — the overlap region should be hollow but PixiJS fills it.
 *
 * Probe for that topology cheaply (pairwise bbox check) and, only when it
 * appears, fall back to `booleanExclude` (XOR) which produces a clean
 * outer-rings-plus-nested-holes structure that `checkForHoles` then
 * tessellates correctly. `polyclip-ts` linearizes beziers at 16 samples /
 * curve — acceptable trade-off because the topology that triggers this is
 * vanishingly rare in real icons (Lucide / Heroicons / Phosphor / Material
 * Symbols all use nested cutouts).
 */
function resolveFillSubPaths(pathComp: PathComponent): SubPath[] {
  if (
    pathComp.fillRule === 'evenodd' &&
    hasOverlappingNonNestedSubPaths(pathComp.subPaths)
  ) {
    return booleanExclude(pathComp.subPaths);
  }
  return pathComp.subPaths;
}

/**
 * Build a `GraphicsPath` populated from a `SubPath[]`. `checkForHoles`
 * makes PixiJS detect any fully-contained subpath and tessellate it as a
 * hole — handles the common "outer outline + nested cutouts" icon shape
 * for both fill-rules. With a single subpath the flag has no effect.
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
    // Fill goes through resolveFillSubPaths so overlapping-evenodd is
    // rendered correctly; nested cutouts skip the XOR fast-path.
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
