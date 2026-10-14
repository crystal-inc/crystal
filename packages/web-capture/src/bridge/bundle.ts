/**
 * Entry of the self-contained IIFE (`webCapture.js`) the native browser injects into an
 * isolated WKContentWorld. Its only global is `__crystalWebCapture` (plus the picker's
 * selection slot); without `window.webkit` every post is a no-op.
 */
import { createPicker } from '../picker/picker';
import { createCapture } from './capture';
import {
  BRIDGE_HANDLER,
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

const api: WebCaptureApi = {
  setPicking: (on) => picker.setPicking(on),
  clearSelection: () => picker.clearSelection(),
  setBusy: (on) => picker.setBusy(on),
  capture: createCapture({ picker, request }),
};

(globalThis as unknown as { __crystalWebCapture: WebCaptureApi }).__crystalWebCapture = api;
