/**
 * Entry of the self-contained IIFE (`webCapture.js`) the native browser injects into an
 * isolated WKContentWorld. Its only global is `__crystalWebCapture` (plus the picker's
 * selection slot); without `window.webkit` every post is a no-op.
 */
import { DEFAULT_CAPTURE_LIMITS } from '../capture-limits';
import { CaptureLimitError } from '../capture-host';
import { extractPageLayers } from '../extract-page-layers';
import { createPicker } from '../picker/picker';
import { createWebViewHost } from './webviewHost';
import {
  BRIDGE_HANDLER,
  PICK_SELECTION_KEY,
  type CaptureResponse,
  type HostRequest,
  type PickerMessage,
  type WebCaptureApi,
} from './protocol';

declare global {
  interface Window {
    webkit?: {
      messageHandlers: Record<
        string,
        { postMessage(message: unknown): Promise<unknown> | void }
      >;
    };
  }
}

const DETACHED_MESSAGE = 'The selected element is no longer on the page.';

const handler = () => window.webkit?.messageHandlers[BRIDGE_HANDLER];
const post = (message: PickerMessage | HostRequest) => handler()?.postMessage(message);
const request = async (r: HostRequest): Promise<string | null> => {
  try {
    return ((await post(r)) as string | null | undefined) ?? null;
  } catch {
    return null;
  }
};

const picker = createPicker((message) => void post(message));
new MutationObserver(() => picker.revalidate()).observe(document, {
  childList: true,
  subtree: true,
});

const respond = (response: CaptureResponse) => JSON.stringify(response);

const api: WebCaptureApi = {
  setPicking: (on) => picker.setPicking(on),
  clearSelection: () => picker.clearSelection(),
  async capture(target) {
    const root = target === 'selection' ? picker.selected() : null;
    if (target === 'selection' && !root)
      return respond({ ok: false, error: 'no-selection', message: 'Nothing is selected.' });
    if (root && !root.isConnected)
      return respond({ ok: false, error: 'element-detached', message: DETACHED_MESSAGE });
    const r = root?.getBoundingClientRect();
    const origin = r ? { x: r.x + scrollX, y: r.y + scrollY } : { x: 0, y: 0 };
    let unresolvedAssets = 0;
    const host = createWebViewHost(async (req) => {
      const out = await request(req);
      if (out === null && req.type === 'fetch') unresolvedAssets += 1;
      return out;
    }, origin);
    try {
      const out = await extractPageLayers(host, {
        limits: DEFAULT_CAPTURE_LIMITS,
        ...(root ? { rootKey: PICK_SELECTION_KEY } : {}),
      });
      return respond({
        ok: true,
        layerTree: out.layerTree,
        warnings: out.warnings,
        unresolvedAssets,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message.includes('CRYSTAL_CAPTURE_ROOT_DETACHED'))
        return respond({ ok: false, error: 'element-detached', message: DETACHED_MESSAGE });
      if (error instanceof CaptureLimitError)
        return respond({ ok: false, error: 'limit', message });
      return respond({ ok: false, error: 'failed', message });
    }
  },
};

(globalThis as unknown as { __crystalWebCapture: WebCaptureApi }).__crystalWebCapture = api;
