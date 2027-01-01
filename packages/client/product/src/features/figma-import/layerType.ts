/** What a Figma layer becomes in the engine. */
import {
  isPersistableInnerRatio,
  isValidRadialPointCount,
  type NodeType,
  type RadialShapeComponent,
} from '@repo/engine/nodes';
import {
  RADIAL_MAX_POINT_COUNT,
  RADIAL_MIN_POINT_COUNT,
} from '@repo/engine/geometry';
import type { FigmaTreeNode } from './buildTree';
import { convertEndpoints } from './convertEndpoints';
import { hasImageFill } from './convertPaint';
import type { FigmaNodeChange as NodeChange } from './parseFigFile';

const FRAME_TYPES = new Set([
  'FRAME',
  'COMPONENT',
  'INSTANCE',
  'SYMBOL',
  'COMPONENT_SET',
  'SECTION_OVERLAY',
]);

const SKIP_TYPES = new Set(['CONNECTOR', 'NONE']);

/**
 * How a Figma STAR / REGULAR_POLYGON imports. Figma stores BOTH the parametric
 * params (`count`, `starInnerScale`) AND a pre-flattened `fillGeometry` outline.
 * We preserve the PARAMETRIC identity (an editable `radialShape`, whose contour
 * the engine derives via the ONE radial kernel, never a stored path) when the
 * point count is within the engine's editable range; otherwise we fall back to
 * the flattened path: surfacing the loss (never silent) only when the params
 * were actually present but unrepresentable. Returns `null` for non-radial types.
 */
type RadialDecision =
  | {
      kind: 'parametric';
      nodeType: 'polygon' | 'star';
      params: RadialShapeComponent;
    }
  | { kind: 'static-path'; feature: string | null; reason: string | null };

export function resolveRadial(
  figmaType: string,
  nc: NodeChange,
): RadialDecision | null {
  if (figmaType !== 'STAR' && figmaType !== 'REGULAR_POLYGON') return null;
  const isStar = figmaType === 'STAR';
  const feature = isStar ? 'Star' : 'Polygon';
  const count = nc.count;

  // No parametric count ⇒ Figma omitted the params for this shape; the flattened
  // fillGeometry path is the faithful representation, so there is no loss to report.
  if (count === undefined)
    return { kind: 'static-path', feature: null, reason: null };

  if (!isValidRadialPointCount(count)) {
    return {
      kind: 'static-path',
      feature,
      reason: `${feature} has ${count} points, outside the editable range ${RADIAL_MIN_POINT_COUNT}–${RADIAL_MAX_POINT_COUNT}; imported as a static path`,
    };
  }

  if (isStar) {
    const innerRatio = nc.starInnerScale;
    if (innerRatio === undefined || !isPersistableInnerRatio(innerRatio)) {
      return {
        kind: 'static-path',
        feature,
        reason:
          'Star inner ratio was missing or out of range; imported as a static path',
      };
    }
    return {
      kind: 'parametric',
      nodeType: 'star',
      params: { pointCount: count, innerRatio },
    };
  }

  return {
    kind: 'parametric',
    nodeType: 'polygon',
    params: { pointCount: count },
  };
}

/** The engine type of a layer, or null when the engine has no equivalent. */
export function mapNodeType({
  type: figmaType,
  node: nc,
  children,
}: FigmaTreeNode): NodeType | null {
  const hasChildren = children.length > 0;
  // CONNECTOR / NONE: engine has no equivalent
  if (SKIP_TYPES.has(figmaType)) return null;

  // INSTANCE: instance metadata filled in by Pass 2 (resolveInstances).
  // COMPONENT / COMPONENT_SET / SYMBOL: flags applied below in processNode.
  if (figmaType === 'SECTION') return 'section';
  // GROUP is a pure grouping container: a transform + children with no box of
  // its own. It maps to the engine's box-less 'group' node (NOT a frame), so
  // it carries neither fill/stroke nor clip/auto-layout (see processNode).
  if (figmaType === 'GROUP') return 'group';
  if (FRAME_TYPES.has(figmaType)) return 'frame';

  // BOOLEAN_OPERATION: Figma pre-flattens the boolean result into the node's
  // own fill/stroke geometry, so it imports as a `path`. This MUST run before
  // the `hasChildren` promotion below: a boolean op carries its operand
  // shapes as children, but rendering those instead of the flattened result
  // would show every operand (wrong for subtract / intersect / exclude).
  if (figmaType === 'BOOLEAN_OPERATION') return 'path';

  // Any non-frame node carrying children is promoted to a frame; otherwise
  // the children would be silently dropped (we have no rect-with-children
  // or image-with-children model). Must run before the image-fill check so
  // an image-filled rectangle with a text child keeps its text.
  if (hasChildren) return 'frame';

  if (figmaType === 'TEXT') return 'text';

  if (hasImageFill(nc.fillPaints) || hasImageFill(nc.backgroundPaints))
    return 'image';

  if (figmaType === 'SLICE') return 'slice';

  if (figmaType === 'RECTANGLE' || figmaType === 'ROUNDED_RECTANGLE')
    return 'rect';
  // A plain ellipse renders via the ellipse primitive; an arc/donut ellipse
  // (progress ring, pie) has its real shape only in `fillGeometry`, so route
  // it to a path. The primitive can't express the inner radius / partial sweep.
  if (figmaType === 'ELLIPSE') return isArcEllipse(nc) ? 'path' : 'ellipse';
  // Arrowheads render only on `arrow` nodes.
  // convertEndpoints is the single source of truth: non-null = there is
  // something visible to render.
  if (figmaType === 'LINE') return convertEndpoints(nc) ? 'arrow' : 'line';

  if (figmaType === 'VECTOR') return 'path';

  // STAR / REGULAR_POLYGON: parametric radial shapes. Preserve the parametric
  // identity (an editable `polygon` / `star` node) when the point count is
  // editable; else route to `path`: Figma's pre-flattened `fillGeometry`, the
  // same command-blob decode a VECTOR / BOOLEAN_OPERATION / arc-ellipse uses.
  // processNode attaches the `radialShape` params / warns on the static fallback.
  const radial = resolveRadial(figmaType, nc);
  if (radial) return radial.kind === 'parametric' ? radial.nodeType : 'path';

  return null;
}

/**
 * An ellipse is an arc/donut (not a plain disc) when its `arcData` carries a
 * non-zero inner radius or a sweep narrower than a full turn. Such shapes only
 * exist faithfully in `fillGeometry`, so they import as paths. A small epsilon
 * absorbs float noise on the full-circle angles Figma stores by default.
 */
function isArcEllipse(nc: NodeChange): boolean {
  const arc = nc.arcData;
  if (!arc) return false;
  const FULL_TURN = Math.PI * 2;
  const sweep = arc.endingAngle - arc.startingAngle;
  return arc.innerRadius > 1e-4 || Math.abs(sweep - FULL_TURN) > 1e-3;
}
