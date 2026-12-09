import type { BrowserCaptureError, BrowserHost } from '@/platform';
import { capturePixelRatio } from '@/shared/web-capture/capturePixelRatio';
import { INSERT_PAGE_VIEWPORT } from '@/shared/web-capture/pageCaptureViewport';
import type { CapturedPageSource } from '../background/convertCapturedPage';

/** A capture this device refused or could not finish; its message is written for the user. */
export class NativeCaptureError extends Error {
  override name = 'NativeCaptureError';
  /** The host's closed reason, which analytics counts (the message stays on this device). */
  readonly error: BrowserCaptureError;
  constructor(error: BrowserCaptureError, message: string) {
    super(message);
    this.error = error;
  }
}

/**
 * Import from web on a device that captures pages itself (the macOS app's hidden capture
 * session), which every account and document on it uses instead of the server. The page is loaded at
 * the same viewport and density as the server's import, so one page imports the same either way.
 * Its tree is answered unchecked: the conversion holds it to the contract in the background.
 */
export function nativeWebLayersRender(
  capturePage: NonNullable<BrowserHost['capturePage']>,
): (url: string, signal?: AbortSignal) => Promise<CapturedPageSource> {
  return async (url, signal) => {
    const captured = await capturePage({
      url,
      signal,
      viewport: {
        ...INSERT_PAGE_VIEWPORT,
        pixelRatio: capturePixelRatio(globalThis.devicePixelRatio ?? 1),
      },
    });
    if (!captured.ok)
      throw new NativeCaptureError(captured.error, captured.message);
    return {
      kind: 'device-capture',
      layerTree: captured.layerTree,
      warnings: captured.warnings,
    };
  };
}
