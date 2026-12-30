import { rasterHeaderSize } from '@repo/shared';
import { dataUrlBytes } from './data-url-bytes';

/** `CaptureHost.imageSize` on the web platform. */
export async function rasterImageSize(
  dataUrl: string,
  maxPixels: number,
): Promise<{ width: number; height: number } | null> {
  try {
    // The page chose these bytes: refuse a declared size past the budget before
    // anything decodes them in this process.
    const declared = rasterHeaderSize(dataUrlBytes(dataUrl));
    if (declared && declared.width * declared.height > maxPixels) return null;
    const bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob());
    const size = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return size.width * size.height > maxPixels ? null : size;
  } catch {
    return null;
  }
}
