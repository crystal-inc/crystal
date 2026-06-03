import { Graphics, GraphicsPath } from 'pixi.js';
import type { BaseNode, SubPath, PathVertex } from '@repo/engine/nodes';
import {
  booleanUnion,
  booleanSubtract,
  booleanIntersect,
  booleanExclude,
  nodeToSubPaths,
} from '@repo/engine/paths';
import { BaseShape } from './BaseShape';
import { drawFills, drawStrokes, type PatternFillOptions } from './helpers';

type BooleanOp = 'union' | 'subtract' | 'intersect' | 'exclude';

/**
 * Position a child's local-space subpaths into the boolean parent's local
 * space. `nodeToSubPaths(child)` returns geometry in the child's OWN local
 * frame (origin at the child's top-left, i.e. `{x:0, y:0, width, height}`),
 * so to compose operands in a common space we apply the child's rotation about
 * its local center, then translate by the child's `(x, y)` offset relative to
 * the boolean parent.
 *
 * Rotation follows the same additive model the rest of the engine uses
 * (`getWorldTransform` / `getNodeRotatedVisualBounds`): ancestor rotation is not
 * propagated here — the boolean parent's own rotation is applied by the
 * container transform (`applyTransform`), and each operand contributes its own
 * local rotation to the silhouette.
 */
function positionChildSubPaths(child: BaseNode): SubPath[] {
  const subPaths = nodeToSubPaths(child);
  if (subPaths.length === 0) return [];

  const t = child.components.transform;
  const rot = t.rotation ?? 0;
  const cx = t.width / 2;
  const cy = t.height / 2;
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);

  const rotateOffset = (h: { x: number; y: number } | null): { x: number; y: number } | null =>
    h === null ? null : { x: h.x * cos - h.y * sin, y: h.x * sin + h.y * cos };

  const place = (v: PathVertex): PathVertex => {
    let lx = v.x;
    let ly = v.y;
    if (rot !== 0) {
      const dx = v.x - cx;
      const dy = v.y - cy;
      lx = cx + dx * cos - dy * sin;
      ly = cy + dx * sin + dy * cos;
    }
    return {
      x: lx + t.x,
      y: ly + t.y,
      handleIn: rot !== 0 ? rotateOffset(v.handleIn) : v.handleIn,
      handleOut: rot !== 0 ? rotateOffset(v.handleOut) : v.handleOut,
      vertexType: v.vertexType,
    };
  };

  return subPaths.map((sp) => ({ closed: sp.closed, vertices: sp.vertices.map(place) }));
}

/**
 * Compute the boolean silhouette of a boolean_operation node's operand
 * children, in the parent's LOCAL coordinate space.
 *
 * Each child's geometry is positioned into the parent frame, then folded
 * together by the op:
 *   - `union`     — all operands merged.
 *   - `subtract`  — the first operand minus the union of the rest.
 *   - `intersect` — the common region of all operands.
 *   - `exclude`   — the symmetric difference (XOR) of all operands.
 *
 * `polyclip-ts` linearizes beziers (16 samples / curve) inside the engine's
 * boolean helpers, so the returned subpaths are polygonal — acceptable for a
 * silhouette fill/stroke.
 */
export function computeBooleanSilhouette(op: BooleanOp, children: readonly BaseNode[]): SubPath[] {
  const operands = children.map(positionChildSubPaths).filter((sp) => sp.length > 0);
  if (operands.length === 0) return [];
  // A single operand has no second operand to combine with — its positioned
  // geometry IS the silhouette for every op.
  if (operands.length === 1) return operands[0]!;

  switch (op) {
    case 'union':
      return booleanUnion(operands.flat());
    case 'intersect':
      return booleanIntersect(operands.flat());
    case 'exclude':
      return booleanExclude(operands.flat());
    case 'subtract': {
      // First operand minus the union of all the rest. `booleanSubtract` takes
      // a single base subpath + single clip subpath, so fold the rest into one
      // clip and subtract it from each base subpath in turn.
      const [base, ...rest] = operands;
      const restFlat = rest.flat();
      const clip = restFlat.length > 1 ? booleanUnion(restFlat) : restFlat;
      let acc = base!;
      for (const c of clip) {
        const next: SubPath[] = [];
        for (const b of acc) {
          next.push(...booleanSubtract(b, c));
        }
        acc = next;
      }
      return acc;
    }
  }
}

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

function buildGraphicsPath(subPaths: SubPath[]): GraphicsPath {
  const path = new GraphicsPath();
  path.checkForHoles = subPaths.length > 1;
  for (const sp of subPaths) {
    const { vertices } = sp;
    if (vertices.length === 0) continue;
    const first = vertices[0]!;
    path.moveTo(first.x, first.y);
    for (let i = 1; i < vertices.length; i++) {
      drawSegmentInto(path, vertices[i - 1]!, vertices[i]!);
    }
    if (vertices.length > 1) {
      drawSegmentInto(path, vertices[vertices.length - 1]!, first);
      path.closePath();
    }
  }
  return path;
}

/**
 * Renders a `boolean_operation` node as the combined silhouette of its operand
 * children, painted with the PARENT's fills/strokes (Figma semantics — the
 * children themselves are NOT painted individually; `NodeSyncRenderer` skips
 * shape creation for any node whose parent carries a `booleanOperation`
 * component).
 *
 * The silhouette is recomputed on every redraw. Child edits dirty the CHILD
 * id, not the parent, so `NodeSyncRenderer` additionally marks the boolean
 * parent dirty whenever a dirty node's parent has a `booleanOperation`
 * component (see the comment there).
 */
export class BooleanOperationShape extends BaseShape {
  private computeSilhouette(): SubPath[] {
    const op = this.node.components.booleanOperation?.op ?? 'union';
    const children = this.context.state.getGraph().getChildren(this.node.id);
    return computeBooleanSilhouette(op, children);
  }

  protected drawShape(g: Graphics): void {
    g.path(buildGraphicsPath(this.computeSilhouette()));
  }

  protected redraw(): void {
    this.graphics.clear();
    // Compute the boolean ONCE per redraw and reuse the built path for both
    // fills and strokes (the base `drawShape(g, inset)` template would
    // recompute the silhouette per fill AND per stroke).
    const silhouette = this.computeSilhouette();
    const fillPath = silhouette.length > 0 ? buildGraphicsPath(silhouette) : null;
    const patternOpts: PatternFillOptions = this.getPatternOpts();

    const fills = this.node.components.fills?.fills ?? [];
    drawFills(this.graphics, fills, (g) => { if (fillPath) g.path(fillPath); }, patternOpts);

    // Strokes outline the silhouette directly — no inset offset (an inset isn't
    // meaningful for an arbitrary compound outline).
    const strokes = this.node.components.strokes?.strokes ?? [];
    if (fillPath) {
      drawStrokes(this.graphics, strokes, (g) => g.path(fillPath), patternOpts);
    }
  }
}
