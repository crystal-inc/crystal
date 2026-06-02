import type { WebImportAsset } from '@repo/api-contracts';

/**
 * Resolve an asset id to its data URL by looking it up in the tree's asset
 * list. Returns null when the id is unknown so the caller can skip the image
 * component (an image node with no src renders as an empty box).
 */
export function resolveImageSrc(
  assetId: string,
  assets: readonly WebImportAsset[],
): string | null {
  const asset = assets.find((a) => a.id === assetId);
  return asset ? asset.dataUrl : null;
}
