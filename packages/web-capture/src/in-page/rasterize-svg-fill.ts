/** Self-contained: hosts may serialize this with fn.toString(). No runtime imports. */

/** SVG image fills need pixels: both native Skia and createImageBitmap decode raster formats only. */
export async function rasterizeSvgFillInPage({
  dataUrl,
  edge,
  displaySize,
  timeoutMs,
}: {
  dataUrl: string;
  edge?: number;
  displaySize?: {
    width: number | null;
    height: number | null;
    density: number;
  };
  timeoutMs: number;
}): Promise<{ dataUrl: string; width: number; height: number } | null> {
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
    if (
      displaySize &&
      (displaySize.width === null || displaySize.height === null)
    ) {
      // HTMLImageElement supplies default natural dimensions even when an SVG
      // has no intrinsic aspect ratio. Only reuse dimensions the SVG declares.
      const separator = dataUrl.indexOf(',');
      const encoded = dataUrl.slice(separator + 1);
      const markup = /;base64$/i.test(dataUrl.slice(0, separator))
        ? new TextDecoder().decode(
            Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0)),
          )
        : decodeURIComponent(encoded);
      const svg = new DOMParser().parseFromString(
        markup,
        'image/svg+xml',
      ).documentElement;
      const declared = (attribute: string, value: number) => {
        const dimension = svg.getAttribute(attribute) ?? '';
        return (
          /^(?:\d+(?:\.\d+)?|\.\d+)(?:px)?$/.test(dimension) &&
          Number.parseFloat(dimension) === value
        );
      };
      if (!declared('width', w) || !declared('height', h)) return null;
    }
    const maxEdge = Math.max(w, h);
    const scale = displaySize
      ? Math.min(
          4096 / maxEdge,
          displaySize.density *
            Math.max(
              (displaySize.width ?? 0) / w,
              (displaySize.height ?? 0) / h,
            ),
        )
      : (edge ?? 1) / maxEdge;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.ceil(w * scale));
    canvas.height = Math.max(1, Math.ceil(h * scale));
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return { dataUrl: canvas.toDataURL('image/png'), width: w, height: h };
  } catch {
    return null;
  }
}
