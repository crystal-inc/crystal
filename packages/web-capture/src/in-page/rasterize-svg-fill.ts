/** Self-contained: hosts may serialize this with fn.toString(). No runtime imports. */

/** SVG image fills need pixels: both native Skia and createImageBitmap decode raster formats only. */
export async function rasterizeSvgFillInPage({
  dataUrl,
  edge,
  timeoutMs,
}: {
  dataUrl: string;
  edge: number;
  timeoutMs: number;
}): Promise<string | null> {
  const image = new Image();
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        image.src = '';
        reject(new Error('SVG image decode timed out'));
      }, timeoutMs);
      image.onload = () => {
        clearTimeout(timer);
        resolve();
      };
      image.onerror = () => {
        clearTimeout(timer);
        reject(new Error('SVG image decode failed'));
      };
      image.src = dataUrl;
    });
    const w = Math.max(1, image.naturalWidth),
      h = Math.max(1, image.naturalHeight);
    const scale = edge / Math.max(w, h);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.ceil(w * scale));
    canvas.height = Math.max(1, Math.ceil(h * scale));
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}
