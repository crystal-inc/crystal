import type { ResolvedSceneTarget } from '@repo/engine/scene';
import { selectionShapeOutline } from './selectionShapeOutline';
import { resolvedTargetCornerGeometry } from '../../selection/cornerGeometry';
import { resolvedTargetSelectionBox } from '../../selection/resolvedSelectionGeometry';
import { cornerGeometryToChrome } from './collectCornerHandlesChrome';
import { hoverContourVertices, type HoverContourCache } from './hoverContour';
import {
  type FlatChromeBox,
  type FlatCornerHandles,
  type FlatChromeHover,
  type FlatChromeSelection,
} from './encodeChrome';

function resolvedTargetBox(target: ResolvedSceneTarget): FlatChromeBox {
  const projection = resolvedTargetSelectionBox(target);
  if (projection === null) {
    return { x: 0, y: 0, w: 0, h: 0, rotation: 0, skew: 0 };
  }
  const { box } = projection;
  return {
    x: box.x,
    y: box.y,
    w: box.width,
    h: box.height,
    rotation: (box.rotation * Math.PI) / 180,
    skew: (box.skew * Math.PI) / 180,
  };
}

export function resolvedTargetCornerHandlesChrome(
  target: ResolvedSceneTarget,
  scale: number,
): FlatCornerHandles | null {
  const geometry = resolvedTargetCornerGeometry(target, scale);
  return geometry === null ? null : cornerGeometryToChrome(geometry);
}

export function resolvedTargetSelectionChrome(
  target: ResolvedSceneTarget,
  isPrimary: boolean,
  cache?: HoverContourCache,
  revision = 0,
): FlatChromeSelection[] {
  const outline = resolvedTargetHoverChrome(target, cache, revision);
  const selection: FlatChromeSelection = {
    bbox: resolvedTargetBox(target),
    ...(!isPrimary ? { contour: outline?.contour } : {}),
    usesComponentAccent: true,
    isPrimary,
    showHandles: false,
    isDropTarget: false,
    handleMask: 0,
  };
  const shape = isPrimary ? selectionShapeOutline(selection, outline) : null;
  return shape ? [selection, shape] : [selection];
}

/**
 * A resolved target's hover outline — the same contour rule the concrete graph
 * gets, so a star inside an instance is outlined as a star exactly as one
 * outside it is. The layer carries its own world affine, which is what places
 * the contour through the instance's whole chain.
 *
 * Selection is not one of the conditions here either, for the reason it is not
 * one in `collectHoverChrome`: an instance that fell silent once picked, while
 * a plain rectangle kept its outline, would be two products on either side of a
 * boundary the user cannot see. An invisible layer still draws nothing — that
 * is a different rule and it survives.
 */
export function resolvedTargetHoverChrome(
  target: ResolvedSceneTarget,
  cache?: HoverContourCache,
  revision = 0,
): FlatChromeHover | null {
  if (!target.node.components.appearance.visible) return null;
  const contour = cache
    ? cache.get(target.node, target.worldAffine, revision)
    : hoverContourVertices(target.node, target.worldAffine);
  return contour === null ? null : { contour, usesComponentAccent: true };
}
