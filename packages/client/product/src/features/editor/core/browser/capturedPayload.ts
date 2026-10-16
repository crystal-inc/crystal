import type { BrowserCaptureResult } from '@/platform/BrowserHost';

/**
 * The most a kept capture may weigh, in characters of its embedded data (`capturedPayloadBytes`).
 * A capture past it is still answered to whoever asked for it, just not kept for the next ask.
 * crystal.design's whole page measured ~9 MB; the capture limits allow ~50.
 */
export const MAX_KEPT_CAPTURE_BYTES = 32_000_000;

/**
 * What a successful capture holds in memory, dominated by its images and fonts: the length of
 * every embedded data URL. A result whose tree is not shaped like a capture weighs nothing here;
 * it fails validation before anything uses it.
 */
export function capturedPayloadBytes(
  result: BrowserCaptureResult & { ok: true },
): number {
  const tree = result.layerTree as
    | { assets?: unknown; fonts?: unknown }
    | null
    | undefined;
  let total = 0;
  for (const list of [tree?.assets, tree?.fonts])
    if (Array.isArray(list))
      for (const item of list) {
        const dataUrl = (item as { dataUrl?: unknown } | null)?.dataUrl;
        if (typeof dataUrl === 'string') total += dataUrl.length;
      }
  return total;
}
