import { mapAffinePoint } from '@repo/engine/geometry';
import type { ResolvedSceneTarget } from '@repo/engine/scene';
import {
  type FlatChromeBox,
  type FlatChromeHover,
  type FlatChromeSelection,
} from './encodeChrome';

function resolvedTargetBox(target: ResolvedSceneTarget): FlatChromeBox {
  const { width, height } = target.node.components.transform;
  const { a, b, c, d } = target.worldAffine;
  const rotation = Math.atan2(b, a);
  const yAxis = Math.atan2(d, c);
  const w = width * Math.hypot(a, b);
  const h = height * Math.hypot(c, d);
  const center = mapAffinePoint(target.worldAffine, {
    x: width / 2,
    y: height / 2,
  });
  return {
    x: center.x - w / 2,
    y: center.y - h / 2,
    w,
    h,
    rotation,
    skew: rotation + Math.PI / 2 - yAxis,
  };
}

export function resolvedTargetSelectionChrome(
  target: ResolvedSceneTarget,
  isPrimary: boolean,
): FlatChromeSelection {
  return {
    bbox: resolvedTargetBox(target),
    usesComponentAccent: true,
    isPrimary,
    showHandles: false,
    isDropTarget: false,
    handleMask: 0,
  };
}

export function resolvedTargetHoverChrome(
  target: ResolvedSceneTarget,
  selected: boolean,
): FlatChromeHover | null {
  if (selected || !target.node.components.appearance.visible) return null;
  return { ...resolvedTargetBox(target), usesComponentAccent: true };
}
