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
import type { ClientContext } from '@orpc/client';
import type { CaptureResult } from '@repo/api-contracts';
import { apiClient } from '@/shared/api/client';
import { resolveOrpcErrorMessage } from '@/shared/api/orpcError';
import { capturePixelRatio } from '@/shared/web-capture/capturePixelRatio';
import { INSERT_PAGE_VIEWPORT } from '@/shared/web-capture/pageCaptureViewport';
import { NativeCaptureError } from './nativeCapture';

/** The same format and display policy for scoped and default capture clients. */
export function createWebLayersCaptureRequest(
  url: string,
  width: number = INSERT_PAGE_VIEWPORT.width,
  height: number = INSERT_PAGE_VIEWPORT.height,
  pixelRatio = capturePixelRatio(globalThis.devicePixelRatio),
) {
  return {
    url,
    viewport: { width, height, pixelRatio, fullHeight: true },
    formatVersion: 2 as const,
  };
}

/** Capture editable layers and diagnostics at 1440×900 CSS px and the current display density. */
export function renderWebLayers(
  url: string,
  width?: number,
  height?: number,
  pixelRatio?: number,
  options: {
    /** Call context, e.g. `callForRawResponseBody`'s. */
    readonly context?: ClientContext;
    readonly signal?: AbortSignal;
  } = {},
): Promise<CaptureResult> {
  return apiClient.capture.renderWebLayers(
    createWebLayersCaptureRequest(url, width, height, pixelRatio),
    options,
  );
}

/**
 * The capture endpoint's `code → user message` policy. The shared `resolveOrpcErrorMessage` owns the
 * detect-code + fallback structure; this map is the only capture-specific part (future server
 * features bring their own).
 */
const CAPTURE_ERROR_MESSAGES: Readonly<Record<string, string>> = {
  UNSAFE_URL: "That URL can't be imported (blocked for safety).",
  CAPTURE_LIMIT_EXCEEDED: 'That page is too large to import.',
  CAPTURE_FAILED:
    "Couldn't capture that page — it may block automated browsers or be unreachable.",
};

/**
 * Map a thrown capture error to a user-facing message (unknown code / network failure → a generic
 * retry hint).
 */
export function captureErrorMessage(err: unknown): string {
  if (err instanceof NativeCaptureError) return err.message;
  return resolveOrpcErrorMessage(
    err,
    CAPTURE_ERROR_MESSAGES,
    'Import failed. Please try again.',
  );
}
