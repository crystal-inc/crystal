/**
 * The raster image files a picker offers: what the render engine decodes,
 * and what the image converter brings to it where the browser reads them
 * (HEIC and TIFF in Safari and the macOS app; AVIF and BMP everywhere).
 */
export const RASTER_IMAGE_EXTENSIONS: readonly string[] = [
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'avif',
  'heic',
  'heif',
  'tif',
  'tiff',
  'bmp',
];

/** The picker filter for an image a design takes: rasters and SVG. */
export function imagePickerFilter() {
  return {
    label: 'Images',
    extensions: [...RASTER_IMAGE_EXTENSIONS, 'svg'],
    mediaTypes: ['image/*'],
  };
}
