import { isSvgFile, readFileAsDataURL } from '@repo/shared';
import {
  convertImage,
  type ConvertedImage,
} from '@/shared/images/convertImage';
import { DOCUMENT_IMAGE_FORMATS } from '@/shared/images/imageConversionRules';

/**
 * A converted image as a `data:` URL, encoded by the browser's file reader
 * rather than on the editor's thread.
 */
export function convertedImageDataUrl(image: ConvertedImage): Promise<string> {
  return readFileAsDataURL(new Blob([image.bytes], { type: image.mimeType }));
}

/**
 * A picked image file as the `data:` URL an image layer's source takes: an
 * SVG as it is, a raster image brought to a format and size the render engine
 * decodes (`convertImage`, which rejects with `ImageConversionError`).
 */
export async function imageFileDataUrl(file: File): Promise<string> {
  if (isSvgFile(file)) return readFileAsDataURL(file);
  return convertedImageDataUrl(
    await convertImage(file, { keep: DOCUMENT_IMAGE_FORMATS }),
  );
}
