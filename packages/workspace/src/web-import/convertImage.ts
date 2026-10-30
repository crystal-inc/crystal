import type { WebImportAsset, WebImportLayerNode } from '@repo/api-contracts';

/** Images paint CSS backgrounds beneath their pixels; native image nodes need a painted owner. */
export function wrapPaintedImage(
  layer: Extract<WebImportLayerNode, { kind: 'image' }>,
): WebImportLayerNode {
  const { assetId, imageFit, ...owner } = layer;
  return {
    ...owner,
    kind: 'frame',
    children: [
      {
        kind: 'image',
        name: `${layer.name} pixels`,
        assetId,
        ...(imageFit ? { imageFit } : {}),
        rect: {
          x: 0,
          y: 0,
          width: layer.rect.width,
          height: layer.rect.height,
        },
        opacity: 1,
        fills: [],
        cornerRadius: 0,
        flow: {
          participation: 'absolute',
          sizing: { horizontal: 'fill', vertical: 'fill' },
        },
      },
    ],
  };
}

/**
 * Upper bound on a single imported image asset, measured against its data-URL
 * STRING length (a conservative proxy for decoded bytes — a base64 payload is
 * ~1.33× its decoded size). An asset over this cap is dropped with a warning
 * rather than staged into the node: a giant data URL would otherwise be
 * persisted into the CRDT document AND handed to the renderer unbounded, and a
 * giant SVG-as-image would be fed to `parseSvg` unbounded. 32 MiB comfortably
 * covers any legitimate single web image while rejecting pathological /
 * adversarial payloads.
 */
export const MAX_IMPORT_ASSET_BYTES = 32 * 1024 * 1024;

/** Is this resolved asset data URL within the {@link MAX_IMPORT_ASSET_BYTES} cap? */
export function isImportAssetWithinCap(dataUrl: string): boolean {
  return dataUrl.length <= MAX_IMPORT_ASSET_BYTES;
}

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
