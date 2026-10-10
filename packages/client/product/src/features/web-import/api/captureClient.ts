/**
 * Capture endpoint wrapper for web-import.
 *
 * Calls the backend through the shared UNIFIED client (`apiClient.capture.renderWebLayers`) — one
 * typed client off the full `apiContract`, so the request lands on `POST /rpc/capture/renderWebLayers`
 * (the server mounts each feature namespaced; see server `main/router.ts`). Uses the plain client
 * (not the `orpc` TanStack-Query utils) because the caller is the non-React `importWebPage`
 * orchestration — a raw promise, no React hook. This file owns only the capture-specific bits: the
 * convenience signature + the `code → user message` policy.
 */
import type { CaptureResult } from '@repo/api-contracts';
import { apiClient } from '@/shared/api/client';
import { resolveOrpcErrorMessage } from '@/shared/api/orpcError';

/**
 * Capture a live URL as lossless browser viewport frames and return the layer tree plus the
 * server's diagnostics (warnings + metrics). The caller threads the warnings to the UI; metrics are
 * observability-only. The original viewport defaults to1440x900 CSS pixels at the current display density.
 */
export function renderWebLayers(
  url: string,
  width = 1440,
  height = 900,
  pixelRatio = Number.isFinite(globalThis.devicePixelRatio) ? Math.max(1, Math.min(3, Math.ceil(globalThis.devicePixelRatio))) : 1,
): Promise<CaptureResult> {
  return apiClient.capture.renderWebLayers({
    url,
    viewport: { width, height, pixelRatio, fullHeight: true },
    mode: 'pixel-perfect',
    formatVersion: 2,
  });
}

/**
 * The capture endpoint's `code → user message` policy. The shared `resolveOrpcErrorMessage` owns the
 * detect-code + fallback structure; this map is the only capture-specific part (future server
 * features bring their own).
 */
const CAPTURE_ERROR_MESSAGES: Readonly<Record<string, string>> = {
  UNSAFE_URL: "That URL can't be imported (blocked for safety).",
  CAPTURE_LIMIT_EXCEEDED: 'That page is too large to import.',
  CAPTURE_FAILED: "Couldn't capture that page — it may block automated browsers or be unreachable.",
};

/**
 * Map a thrown capture error to a user-facing message (unknown code / network failure → a generic
 * retry hint).
 */
export function captureErrorMessage(err: unknown): string {
  return resolveOrpcErrorMessage(err, CAPTURE_ERROR_MESSAGES, 'Import failed. Please try again.');
}
