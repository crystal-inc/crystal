import { WebImportLayerTreeSchema } from '@repo/api-contracts';
import { INSERT_PAGE_VIEWPORT } from '@/features/editor/core/browser/captureFromBrowser';
import type { BrowserHost } from '@/platform';
import { capturePixelRatio } from '@/shared/web-capture/capturePixelRatio';
import type { WebLayersCapture } from '../core/importWebPage';

/** A capture this device refused or could not finish; its message is written for the user. */
export class NativeCaptureError extends Error {
  override name = 'NativeCaptureError';
}

/**
 * Import from web on a device that captures pages itself (the macOS app's hidden capture
 * session), for an account or document the server does not capture for. The page is loaded at
 * the same viewport and density as the server's import, so one page imports the same either way.
 */
export function nativeWebLayersRender(
  capturePage: NonNullable<BrowserHost['capturePage']>,
): (url: string) => Promise<WebLayersCapture> {
  return async (url) => {
    const captured = await capturePage({
      url,
      viewport: {
        ...INSERT_PAGE_VIEWPORT,
        pixelRatio: capturePixelRatio(globalThis.devicePixelRatio ?? 1),
      },
    });
    if (!captured.ok) throw new NativeCaptureError(captured.message);
    return {
      layerTree: WebImportLayerTreeSchema.parse(captured.layerTree),
      warnings: captured.warnings.map((warning) => ({
        ...(typeof warning === 'object' &&
        warning !== null &&
        'code' in warning &&
        typeof warning.code === 'string'
          ? { code: warning.code }
          : {}),
        message:
          typeof warning === 'object' && warning !== null && 'message' in warning
            ? String(warning.message)
            : String(warning),
      })),
    };
  };
}
