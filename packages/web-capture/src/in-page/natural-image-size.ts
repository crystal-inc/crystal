/** Self-contained: hosts may serialize this with fn.toString(). No runtime imports. */

/**
 * The size an image has on its own. `ratioOnly`: an SVG that declares no lengths, only the
 * proportions of its `viewBox`; CSS draws one as large as it fits. Null where it has neither.
 */
export async function naturalImageSizeInPage({
  dataUrl,
  timeoutMs,
}: {
  dataUrl: string;
  timeoutMs: number;
}): Promise<{ width: number; height: number; ratioOnly: boolean } | null> {
  if (/^data:image\/svg\+xml[;,]/i.test(dataUrl)) {
    try {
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
      const [width, height] = ['width', 'height'].map((side) => {
        const length = svg.getAttribute(side)?.trim() ?? '';
        return /^[\d.]+(?:px)?$/.test(length) ? Number.parseFloat(length) : 0;
      }) as [number, number];
      const [boxWidth = 0, boxHeight = 0] = (svg.getAttribute('viewBox') ?? '')
        .trim()
        .split(/[\s,]+/)
        .slice(2)
        .map(Number);
      if (width > 0 && height > 0) return { width, height, ratioOnly: false };
      if (!(boxWidth > 0 && boxHeight > 0)) return null;
      const ratio = boxWidth / boxHeight;
      if (width > 0) return { width, height: width / ratio, ratioOnly: false };
      if (height > 0)
        return { width: height * ratio, height, ratioOnly: false };
      return { width: boxWidth, height: boxHeight, ratioOnly: true };
    } catch {
      return null;
    }
  }
  const image = new Image();
  const loaded = await new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(false), timeoutMs);
    const settle = (answer: boolean) => () => {
      clearTimeout(timer);
      resolve(answer);
    };
    image.onload = settle(true);
    image.onerror = settle(false);
    image.src = dataUrl;
  });
  return loaded && image.naturalWidth > 0 && image.naturalHeight > 0
    ? {
        width: image.naturalWidth,
        height: image.naturalHeight,
        ratioOnly: false,
      }
    : null;
}
