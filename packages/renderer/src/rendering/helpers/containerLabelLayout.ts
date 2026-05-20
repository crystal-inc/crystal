import { getRotatedCornersWorld, type ViewportState } from '@repo/engine/geometry';
import { getDisplayConfig, getParentingConfig, hasComponent, type BaseNode } from '@repo/engine/nodes';

interface GraphShim {
  getParent(id: string): BaseNode | null;
}

export interface LabelAnchor {
  x: number;
  y: number;
  maxWidth: number;
}

/**
 * Compute the screen-space anchor point for a container label.
 * Anchor is at the rotated top-left corner of the frame, projected to screen,
 * then lifted by `gapPx` in screen-space y.
 */
export function computeContainerLabelLayout(
  worldX: number,
  worldY: number,
  width: number,
  height: number,
  rotationDeg: number,
  viewport: ViewportState,
  gapPx: number,
): LabelAnchor {
  const corners = getRotatedCornersWorld(worldX, worldY, width, height, rotationDeg);
  const tl = corners[0]!;
  return {
    x: tl.x * viewport.scale + viewport.x,
    y: tl.y * viewport.scale + viewport.y - gapPx,
    maxWidth: width * viewport.scale,
  };
}

/**
 * Binary-search the longest prefix of `text` whose width (via `measure`)
 * plus the ellipsis fits within `maxWidth`. Returns the original text when
 * it fits with slack (strictly less than `maxWidth`), or just the ellipsis
 * when not even one character fits.
 *
 * The strict-`<` early-return is deliberate: at exact-equal screen-pixel
 * widths sub-pixel rendering can clip; truncating there is the safer choice.
 */
export function truncateToWidth(
  text: string,
  maxWidth: number,
  measure: (s: string) => number,
  ellipsis = '…',
): string {
  if (measure(text) < maxWidth) return text;

  const ellipsisWidth = measure(ellipsis);
  if (ellipsisWidth > maxWidth) return ellipsis;

  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if (measure(text.slice(0, mid)) + ellipsisWidth <= maxWidth) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return text.slice(0, lo) + ellipsis;
}

/**
 * Returns true when this node should receive a container label.
 * Eligible: frame or section, visible, not a variant inside a component set,
 * and not nested inside a parent that suppresses child container labels
 * (frame as parent hides; section as parent shows).
 */
export function eligibleForLabel(node: BaseNode, graph: GraphShim): boolean {
  if (!getParentingConfig(node).acceptsChildren) return false;
  if (node.components.appearance.visible === false) return false;

  const parent = graph.getParent(node.id);

  if (hasComponent(node, 'component') && !hasComponent(node, 'componentSet')) {
    if (parent && hasComponent(parent, 'componentSet')) return false;
  }

  if (parent && getDisplayConfig(parent).hidesChildContainerLabels) return false;

  return true;
}
