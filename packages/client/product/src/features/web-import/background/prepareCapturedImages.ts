import type { WebImportLayerTree } from '@repo/api-contracts';
import { decodeDataUrl, encodeImageDataUrl } from '@repo/shared';
import { MAX_IMPORT_ASSET_BYTES } from '@repo/workspace/web-import';
import {
  DOCUMENT_IMAGE_FIT,
  DOCUMENT_IMAGE_FORMATS,
  planImageConversion,
  type ImageFit,
} from '@/shared/images/imageConversionRules';
import { reencodeImage } from '@/shared/images/reencodeImage';

const SVG_DATA_URL = /^data:image\/svg\+xml[;,]/i;

/**
 * What an imported raster may be: the document's limits, in bytes whose
 * base64 `data:` URL stays within the import's asset cap.
 */
const CAPTURED_IMAGE_FIT: ImageFit = {
  ...DOCUMENT_IMAGE_FIT,
  maxBytes: Math.floor(((MAX_IMPORT_ASSET_BYTES - 64) * 3) / 4),
};

/**
 * A captured page's raster images in formats and sizes the render engine
 * decodes, before the page becomes an import: an image in a document format
 * within the limits is kept as it is, any other is decoded and encoded again
 * (`reencodeImage`, on this thread: the task calling it already runs in the
 * background worker), scaled down to fit the import's asset cap when it is
 * over it. Asset ids do not change, so every layer still finds its
 * image; the content hash is taken later, from the bytes kept. An image no
 * decoder here reads is left out, and the import reports it as a missing
 * asset. SVG images and data URLs that do not decode are left to the import.
 */
export async function prepareCapturedImages(
  tree: WebImportLayerTree,
  signal: AbortSignal,
): Promise<WebImportLayerTree> {
  let changed = false;
  const assets: WebImportLayerTree['assets'] = [];
  for (const asset of tree.assets) {
    signal.throwIfAborted();
    if (SVG_DATA_URL.test(asset.dataUrl)) {
      assets.push(asset);
      continue;
    }
    const decoded = decodeDataUrl(asset.dataUrl);
    if (
      !decoded.ok ||
      planImageConversion(
        decoded.bytes,
        DOCUMENT_IMAGE_FORMATS,
        CAPTURED_IMAGE_FIT,
      ).kind === 'keep'
    ) {
      assets.push(asset);
      continue;
    }
    changed = true;
    const image = await reencodeImage(
      decoded.bytes as Uint8Array<ArrayBuffer>,
      { fit: CAPTURED_IMAGE_FIT, signal },
    );
    if (image.ok)
      assets.push({ id: asset.id, dataUrl: encodeImageDataUrl(image.bytes) });
  }
  return changed ? { ...tree, assets } : tree;
}
