import { SVG_MIME, isSvgFile, sha256Async } from '@repo/shared';
import type { WorkspaceDoc } from '@repo/workspace';
import { convertImage } from '@/shared/images/convertImage';
import { DOCUMENT_IMAGE_FORMATS } from '@/shared/images/imageConversionRules';

/** A raster image kept with the document: the key that names it and its size. */
export interface StagedRasterImage {
  readonly key: string;
  readonly width: number;
  readonly height: number;
}

/** A raster image ready for a document (`addImageWhenRoom(key, bytes)`), not in one yet. */
export interface PreparedRasterImage extends StagedRasterImage {
  readonly bytes: Uint8Array<ArrayBuffer>;
}

/**
 * Bring a raster image to a format and size the render engine decodes
 * (`convertImage`) and name its bytes, both away from the editor's thread.
 * Rejects with `ImageConversionError` when the image cannot be read.
 */
export async function prepareRasterImage(
  file: Blob,
): Promise<PreparedRasterImage> {
  const { bytes, width, height } = await convertImage(file, {
    keep: DOCUMENT_IMAGE_FORMATS,
  });
  return { key: await sha256Async(bytes), bytes, width, height };
}

/**
 * Prepare a raster image (`prepareRasterImage`), hand its bytes to the
 * document and answer the key that names them with the size it was kept at.
 */
export async function stageRasterImage(
  doc: WorkspaceDoc,
  file: Blob,
): Promise<StagedRasterImage> {
  const { key, bytes, width, height } = await prepareRasterImage(file);
  await doc.addImageWhenRoom(key, bytes);
  return { key, width, height };
}

/**
 * Hand image bytes to the document and answer the key that names them. A fill
 * or an image node then references the key; the bytes are kept once. A raster
 * image goes through `stageRasterImage`; SVG bytes are kept as they are.
 */
export async function stageImage(
  doc: WorkspaceDoc,
  file: Blob,
): Promise<string> {
  if (file instanceof File ? isSvgFile(file) : file.type === SVG_MIME) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const key = await sha256Async(bytes);
    await doc.addImageWhenRoom(key, bytes);
    return key;
  }
  return (await stageRasterImage(doc, file)).key;
}
