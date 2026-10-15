import { DEFAULT_CAPTURE_LIMITS } from '../capture-limits';
import { CaptureLimitError } from '../capture-host';
import { extractPageLayers } from '../extract-page-layers';
import type { Picker } from '../picker/picker';
import { createWebViewHost } from './webviewHost';
import {
  PICK_SELECTION_KEY,
  type CaptureResponse,
  type CaptureTarget,
  type HostRequest,
} from './protocol';

export interface CaptureDeps {
  picker: Picker;
  /** page → native request that awaits a reply; null when native cannot answer. */
  request: (r: HostRequest) => Promise<string | null>;
  extract?: typeof extractPageLayers;
}

const DETACHED_MESSAGE = 'The selected element is no longer on the page.';
const respond = (response: CaptureResponse) => JSON.stringify(response);
const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

/** Capture the page or the picked element in place, as `JSON.stringify(CaptureResponse)`. */
export function createCapture({ picker, request, extract = extractPageLayers }: CaptureDeps) {
  return async (target: CaptureTarget): Promise<string> => {
    const root = target === 'selection' ? picker.selected() : null;
    if (target === 'selection' && !root)
      return respond({ ok: false, error: 'no-selection', message: 'Nothing is selected.' });
    if (root && !root.isConnected)
      return respond({ ok: false, error: 'element-detached', message: DETACHED_MESSAGE });
    const r = root?.getBoundingClientRect();
    const origin = r ? { x: r.x + scrollX, y: r.y + scrollY } : { x: 0, y: 0 };
    const host = createWebViewHost(request, origin);
    // Visual regions are pixel snapshots of the live viewport: the picker's outlines must be
    // gone from the screen (painted, not just styled) before the first one is taken.
    const overlayShown = picker.suspendOverlay();
    const releaseBusy = picker.markBusy();
    try {
      if (overlayShown) {
        await nextFrame();
        await nextFrame();
      }
      const out = await extract(host, {
        limits: DEFAULT_CAPTURE_LIMITS,
        // A region is a native snapshot of what is already painted, so cropping an
        // image native could not fetch costs no page isolation.
        cropFailedImages: true,
        ...(root ? { rootKey: PICK_SELECTION_KEY } : {}),
      });
      return respond({
        ok: true,
        layerTree: out.layerTree,
        warnings: out.warnings,
        // Images still without pixels once the native fetch and the
        // viewport crop have both had their chance.
        unresolvedAssets: out.missingImages,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message.includes('CRYSTAL_CAPTURE_ROOT_DETACHED'))
        return respond({ ok: false, error: 'element-detached', message: DETACHED_MESSAGE });
      if (error instanceof CaptureLimitError)
        return respond({ ok: false, error: 'limit', message });
      return respond({ ok: false, error: 'failed', message });
    } finally {
      releaseBusy();
      picker.resumeOverlay();
    }
  };
}
