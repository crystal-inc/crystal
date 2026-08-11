import {
  transformComponentFromAffine,
  type AffineBox,
} from '@repo/engine/geometry';
import type { ResolvedSceneTarget } from '@repo/engine/scene';

export function resolvedTargetSelectionBox(
  target: ResolvedSceneTarget,
): { readonly box: AffineBox; readonly flipHorizontal: boolean } | null {
  const transform = transformComponentFromAffine(
    target.node.components.transform,
    target.worldAffine,
  );
  if (transform === null) return null;
  return {
    box: {
      x: transform.x,
      y: transform.y,
      width: transform.width,
      height: transform.height,
      rotation: transform.rotation,
      skew: transform.skew ?? 0,
    },
    flipHorizontal: transform.flipHorizontal ?? false,
  };
}
