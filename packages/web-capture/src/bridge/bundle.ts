/**
 * Entry of the self-contained IIFE (`webCapture.js`) the native browser injects into an
 * isolated WKContentWorld: the element picker and nothing else (a capture runs in a hidden
 * session, never in the visible page). Its only global is `__crystalWebCapture`; without
 * `window.webkit` every post is a no-op.
 */
import { createPicker, elementAtPoint } from '../picker/picker';
import {
  BRIDGE_HANDLER,
  type PickerMessage,
  type WebCaptureApi,
} from './protocol';

declare global {
  interface Window {
    webkit?: {
      messageHandlers: Record<string, { postMessage(message: unknown): void }>;
    };
  }
}

const post = (message: PickerMessage) =>
  window.webkit?.messageHandlers[BRIDGE_HANDLER]?.postMessage(message);

const picker = createPicker(post);
new MutationObserver(() => picker.revalidate()).observe(document, {
  childList: true,
  subtree: true,
});

const api: WebCaptureApi = {
  setPicking: (on) => picker.setPicking(on),
  clearSelection: () => picker.clearSelection(),
  setBusy: (on) => picker.setBusy(on),
  elementAt: (x, y) => elementAtPoint(x, y),
};

(
  globalThis as unknown as { __crystalWebCapture: WebCaptureApi }
).__crystalWebCapture = api;
