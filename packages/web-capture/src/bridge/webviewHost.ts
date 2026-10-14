import { captureDomSnapshot } from '../dom-snapshot';
import { fetchAssetInPage } from '../in-page/fetch-asset';
import { rasterizeSvgFillInPage } from '../in-page/rasterize-svg-fill';
import { releaseCaptureState } from '../in-page/release-state';
import type { CaptureHost } from '../capture-host';
import type { HostRequest } from './protocol';

/**
 * CaptureHost running in the page itself; native fills what the page cannot reach.
 *
 * Methods stay thin: `extractPageLayers` already owns the deadlines, the error → null
 * mapping and the SVG edge clamp around `fetchAsset` / `rasterizeSvgFill`.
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
    // A region is a native snapshot of what is already painted, so cropping an
    // image native could not fetch costs no page isolation.
    cropFailedImages: true,
    snapshot: async (options) => captureDomSnapshot(options),
    release: async (key) => releaseCaptureState(key),
    fetchAsset: async (url, limits) =>
      (await fetchAssetInPage({
        url,
        cap: limits.maxSingleResourceBytes,
        timeout: limits.maxEvaluateMs,
      })) ?? (/^https?:/.test(url) ? request({ type: 'fetch', url }) : null),
    // Never isolate regions in the user's live page; snapshot only what is fully visible.
    captureVisualRegion: async ({ layer }) => {
      const x = origin.x + layer.rect.x - scrollX;
      const y = origin.y + layer.rect.y - scrollY;
      const { width, height } = layer.rect;
      if (x < 0 || y < 0 || x + width > innerWidth || y + height > innerHeight) return null;
      return request({ type: 'snapshot', rect: { x, y, width, height } });
    },
    rasterizeSvgFill: (dataUrl, edge, timeoutMs) =>
      rasterizeSvgFillInPage({ dataUrl, edge, timeoutMs }),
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
