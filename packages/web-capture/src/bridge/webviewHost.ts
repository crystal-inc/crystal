import { DEFAULT_CAPTURE_LIMITS } from '../capture-limits';
import type { CaptureHost } from '../capture-host';
import { fetchAssetInPage } from '../in-page/fetch-asset';
import type { HostRequest } from './protocol';

/**
 * CaptureHost running in the page itself; native fills what the page cannot reach.
 *
 * `evaluate` calls the closure directly — it is already in the page. An image is read with the
 * page's own fetch first and, failing that, by native (cookie-scoped, any origin). This host
 * loads no source fonts.
 *
 * `origin` is the capture root's document position (`{0,0}` for a page capture). Layer rects
 * are root-relative in an element capture, so visual regions add it back before converting
 * to viewport coordinates.
 */
export function createWebViewHost(
  request: (r: HostRequest) => Promise<string | null>,
  origin: { x: number; y: number },
): CaptureHost {
  let n = 0;
  return {
    newStateKey: () => `__crystalCapture_${Date.now()}_${n++}`,
    evaluate: async <A, R>(fn: (arg: A) => R, arg: A): Promise<Awaited<R>> => await fn(arg),
    readLoadedAsset: async (url, kind) =>
      kind !== 'Image'
        ? null
        : ((await fetchAssetInPage({
            url,
            cap: DEFAULT_CAPTURE_LIMITS.maxSingleResourceBytes,
            timeout: DEFAULT_CAPTURE_LIMITS.maxEvaluateMs,
          })) ?? (/^https?:/.test(url) ? request({ type: 'fetch', url }) : null)),
    readStyleSheets: async () => [],
    normalizeFont: async () => null,
    // Never isolate regions in the user's live page; snapshot only what is fully visible.
    captureVisualRegion: async ({ layer }) => {
      const x = origin.x + layer.rect.x - scrollX;
      const y = origin.y + layer.rect.y - scrollY;
      const { width, height } = layer.rect;
      if (x < 0 || y < 0 || x + width > innerWidth || y + height > innerHeight) return null;
      return request({ type: 'snapshot', rect: { x, y, width, height } });
    },
    imageSize: async (dataUrl, maxPixels) => {
      try {
        const bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob());
        const size = { width: bitmap.width, height: bitmap.height };
        bitmap.close();
        return size.width * size.height > maxPixels ? null : size;
      } catch {
        return null;
      }
    },
  };
}
